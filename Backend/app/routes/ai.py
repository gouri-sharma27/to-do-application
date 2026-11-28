import json
import os
import re
import time
from datetime import date

import requests
from flask import Blueprint, current_app, jsonify, request
from flask_jwt_extended import jwt_required

from app.models.task import Task
from app.routes.helpers import err, uid

ai_bp = Blueprint("ai", __name__)

# All three providers speak the same "OpenAI-style" chat API, so one function serves them.
# Choose with AI_PROVIDER in .env: gemini | grok | groq
PROVIDERS = {
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "GEMINI_API_KEY", "GEMINI_MODEL"),
    "grok": ("https://api.x.ai/v1/chat/completions", "GROK_API_KEY", "GROK_MODEL"),
    "groq": ("https://api.groq.com/openai/v1/chat/completions", "GROQ_API_KEY", "GROQ_MODEL"),
}
MAX_TASKS = 25
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")

STRATEGIES = {
    "deadline": "Deadline First: put overdue and earliest-due tasks first, then higher priority.",
    "deep_work": "Deep Work First: front-load the high-priority, longest and hardest tasks while energy is high, "
                 "and leave small easy tasks for the end.",
    "quick_wins": "Quick Wins First: start with short, easy tasks to build momentum, then do the bigger ones.",
}


def to_minutes(hhmm):
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def to_hhmm(minutes):
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def ask_ai(prompt):
    """Send one prompt to the chosen AI provider. Returns text, provider, model, token count, time taken."""
    name = os.getenv("AI_PROVIDER", "gemini").strip().lower()
    if name not in PROVIDERS:
        raise RuntimeError("AI_PROVIDER must be gemini, grok or groq")
    url, key_var, model_var = PROVIDERS[name]
    key, model = os.getenv(key_var, ""), os.getenv(model_var, "")
    if not key or not model:
        raise RuntimeError(f"{key_var} and {model_var} must be set in Backend/.env")
    body = {
        "model": model,
        "messages": [
            {"role": "system", "content": "You are a careful daily planner. Reply with JSON only."},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.3,
        "response_format": {"type": "json_object"},
    }
    headers = {"Authorization": "Bearer " + key}
    started = time.perf_counter()
    r = requests.post(url, headers=headers, json=body, timeout=40)
    if r.status_code == 400:
        # Some models do not support JSON mode: try again without it
        body.pop("response_format")
        r = requests.post(url, headers=headers, json=body, timeout=40)
    r.raise_for_status()
    elapsed = int((time.perf_counter() - started) * 1000)
    data = r.json()
    text = data["choices"][0]["message"]["content"] or ""
    # Remove ```json ... ``` fences if the model added them
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
    tokens = (data.get("usage") or {}).get("total_tokens")
    return {"text": text, "provider": name, "model": model, "tokens": tokens, "latencyMs": elapsed}


def due_label(task):
    return task.due_date.isoformat() if task.due_date else ""


def build_prompt(tasks, start, end, strategy, crosses):
    lines = []
    for t in tasks:
        lines.append(
            f'- id={t.id} | title="{t.title}" | priority={t.priority} | '
            f'due={due_label(t) or "none"} | notes="{(t.description or "")[:120]}"'
        )
    return (
        f"Today is {date.today().isoformat()}. The user is free from {start} to {end} (24-hour time)"
        + (", and the window continues past midnight into the next day (write times after midnight as 00:15, 01:30, etc.).\n" if crosses else ".\n") +
        f"Strategy - {STRATEGIES[strategy]}\n"
        "Tasks to schedule (pending or in progress):\n" + "\n".join(lines) + "\n\n"
        "Build a realistic timeline for this window. Rules:\n"
        "- Estimate a sensible length for each task (15 to 120 minutes) from its title, notes and priority.\n"
        "- Follow the strategy above for the order of tasks.\n"
        "- Add a recovery break of exactly 15 minutes after about 90 minutes of continuous work. Never put two breaks in a row, and do not end the plan with a break.\n"
        "- Everything must fit between the start and end time, with no overlaps.\n"
        "- If not everything fits, leave out the least important tasks and list their ids in 'skipped'.\n"
        "- Use only the task ids given above.\n"
        'Reply as JSON: {"tip": "one short helpful sentence", "plan": [{"start": "HH:MM", "end": "HH:MM", '
        '"taskId": 12 or null for a break, "note": "short sentence"}], "skipped": [ids]}'
    )


def clean_plan(data, tasks, start, total_minutes):
    """Keep only valid, in-window, non-overlapping blocks, whatever the AI returned.
    Times are handled as minutes since midnight today, so a window can run past midnight."""
    ids = {t.id: t for t in tasks}
    lo = to_minutes(start)
    hi = lo + total_minutes

    def absolute(hhmm):
        m = to_minutes(hhmm)
        return m if m >= lo else m + 1440  # earlier than the start means "after midnight"

    plan, last_end, rank, used = [], lo, 0, set()
    items = data.get("plan") if isinstance(data, dict) else None
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        s, e = str(item.get("start", "")), str(item.get("end", ""))
        if not (TIME_RE.match(s) and TIME_RE.match(e)):
            continue
        sm, em = absolute(s), absolute(e)
        if sm < last_end or em <= sm or em > hi:
            continue
        task_id = item.get("taskId")
        if isinstance(task_id, str) and task_id.strip().isdigit():
            task_id = int(task_id.strip())  # some models send ids as text
        task = ids.get(task_id) if isinstance(task_id, int) and task_id not in used else None
        if task is None:
            # A break: never two in a row, and never longer than 20 minutes
            if plan and plan[-1]["isBreak"]:
                continue
            if em - sm > 20:
                em = sm + 15
                e = to_hhmm(em % 1440)
        block = {"start": s, "end": e, "durationMinutes": em - sm, "isBreak": task is None,
                 "nextDay": sm >= 1440, "taskId": None, "rank": None, "priority": None, "dueDate": "", "note": ""}
        if task:
            rank += 1
            used.add(task.id)
            block.update(taskId=str(task.id), title=task.title, priority=task.priority,
                         dueDate=due_label(task), rank=rank, note=str(item.get("note") or "")[:200])
        else:
            block.update(title="Recovery break", note="Short break to recharge")
        plan.append(block)
        last_end = em
    while plan and plan[-1]["isBreak"]:
        plan.pop()  # no point ending the plan with a break
    skipped = [
        {"taskId": str(t.id), "title": t.title, "priority": t.priority, "dueDate": due_label(t),
         "reason": "Insufficient time within available free hours"}
        for t in tasks if t.id not in used
    ]
    tip = str(data.get("tip") or data.get("summary") or "")[:300] if isinstance(data, dict) else ""
    return {
        "tip": tip,
        "plan": plan,
        "skipped": skipped,
        "totalScheduledMinutes": sum(b["durationMinutes"] for b in plan),
    }


@ai_bp.post("/daily-plan")
@jwt_required()
def daily_plan():
    body = request.get_json(silent=True) or {}
    start = str(body.get("startTime", "")).strip()
    strategy = str(body.get("strategy") or "deadline").strip()
    if strategy not in STRATEGIES:
        return err("strategy must be deadline, deep_work or quick_wins", 400)
    if not TIME_RE.match(start):
        return err("startTime must look like 09:00", 400)

    # The window can be given as availableMinutes (preferred) or as an endTime
    if body.get("availableMinutes") is not None:
        try:
            minutes = int(body["availableMinutes"])
        except (TypeError, ValueError):
            return err("availableMinutes must be a number", 400)
    else:
        end_in = str(body.get("endTime", "")).strip()
        if not TIME_RE.match(end_in):
            return err("Send availableMinutes or a valid endTime", 400)
        minutes = (to_minutes(end_in) - to_minutes(start)) % 1440 or 1440
    if minutes < 15 or minutes > 960:
        return err("Available time must be between 15 minutes and 16 hours", 400)
    end_abs = to_minutes(start) + minutes
    crosses = end_abs >= 1440
    end = to_hhmm(end_abs % 1440)

    tasks = (
        Task.query.filter_by(user_id=uid()).filter(Task.status.in_(["pending", "in_progress"]))
        .order_by(Task.due_date.is_(None), Task.due_date, Task.id)
        .limit(MAX_TASKS)
        .all()
    )
    if not tasks:
        return err("You have no pending tasks to plan", 400)

    try:
        ai = ask_ai(build_prompt(tasks, start, end, strategy, crosses))
        data = json.loads(ai["text"])
    except RuntimeError as ex:
        return err(str(ex), 500)
    except (requests.RequestException, KeyError, ValueError) as ex:
        detail = ""
        resp = getattr(ex, "response", None)
        if resp is not None:
            detail = f" | status {resp.status_code}: {resp.text[:300]}"
        # Shows the real reason in the backend terminal
        current_app.logger.error("AI planner failed (%s): %r%s", os.getenv("AI_PROVIDER", "gemini"), ex, detail)
        return err("The AI could not make a plan right now. Please try again.", 502)

    result = clean_plan(data, tasks, start, minutes)
    if not result["plan"]:
        return err("The AI gave an unusable plan. Please try again.", 502)
    result.update(provider=ai["provider"], model=ai["model"], latencyMs=ai["latencyMs"],
                  tokens=ai["tokens"], startTime=start, endTime=end, strategy=strategy, crossesMidnight=crosses)
    return jsonify(result)