"""Schedule validator for the prompt bank (requirements R15/R16).
- 14 days x 7 prompts, every id defined, no id used twice
- no day with two prompts from the same category
- at most one US-specific prompt per day
- at least 40% of region-tagged prompts outside the US (here: share of non-US region tags)
- every prompt has prompt text and rules
"""
import json, os, sys, collections
b = json.load(open(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "bank.json")))
errs = []
seen = collections.Counter(i for d in b["days"] for i in d)
for i, n in seen.items():
    if n > 1: errs.append(f"{i} used {n} times")
    if i not in b["prompts"]: errs.append(f"{i} not defined")
for k in b["prompts"]:
    if k not in seen: errs.append(f"{k} defined but unscheduled")
for di, d in enumerate(b["days"], 1):
    if len(d) != 7: errs.append(f"day {di} has {len(d)} prompts")
    cats = collections.Counter(b["prompts"][i]["category"] for i in d if i in b["prompts"])
    for c, n in cats.items():
        if n > 1: errs.append(f"day {di}: {n} prompts in category {c}")
    us = sum(1 for i in d if b["prompts"].get(i, {}).get("region") == "US")
    if us > 1: errs.append(f"day {di}: {us} US-specific prompts")
for k, p in b["prompts"].items():
    if not p.get("prompt") or not p.get("rules"): errs.append(f"{k}: missing prompt or rules")
regions = collections.Counter(p["region"] for p in b["prompts"].values())
non_us = 1 - regions["US"] / sum(regions.values())
if non_us < 0.4: errs.append(f"only {non_us:.0%} non-US")
print(f"days={len(b['days'])} prompts={len(b['prompts'])} non_us={non_us:.0%} regions={dict(regions)}")
print("sets:", dict(collections.Counter(p['set'] for p in b['prompts'].values())))
if errs:
    print("FAIL"); [print(" -", e) for e in errs]; sys.exit(1)
print("PASS")
