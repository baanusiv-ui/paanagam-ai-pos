"""POS metadata-only audit. Never fetch document contents or change cloud resources."""
import argparse
import hashlib
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPRedirectHandler

PROJECT = "cryptic-form-279508"
DB = "projects/" + PROJECT + "/databases/ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3"
RELEASE = "projects/" + PROJECT + "/releases/cloud.firestore/" + DB.rsplit("/", 1)[-1]
SA = "paanagam-pos-runtime@" + PROJECT + ".iam.gserviceaccount.com"
FS = "https://firestore.googleapis.com/v1/"
RULES = "https://firebaserules.googleapis.com/v1/"
IAM = "https://iam.googleapis.com/v1/"
KEYS = IAM + "projects/" + PROJECT + "/serviceAccounts/" + SA + "/keys?keyTypes=USER_MANAGED"

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def classify_backup_error(raw):
    """Return fixed diagnostic categories only; never print provider error bodies."""
    try:
        error = json.loads(raw).get("error", {})
        message = error.get("message", "")
        if not isinstance(message, str):
            return "UNCLASSIFIED"
        reasons = [d.get("reason", "") for d in error.get("details", []) if isinstance(d, dict)]
        if any(r in ("BILLING_DISABLED", "BILLING_NOT_ENABLED", "PROJECT_BILLING_DISABLED") for r in reasons):
            return "BILLING_RESTRICTION"
        msg = message.lower()
        if "billing" in msg or "blaze" in msg or "pay-as-you-go" in msg:
            return "POSSIBLE_BILLING_RESTRICTION"
        if "filter" in msg or "databaseuid" in msg or "database_uid" in msg:
            return "POSSIBLE_FILTER_REJECTION"
        if "shared quota" in msg or "not supported" in msg or "not available" in msg:
            return "POSSIBLE_FEATURE_RESTRICTION"
        if error.get("status") == "INVALID_ARGUMENT":
            return "INVALID_ARGUMENT_UNCLASSIFIED"
        return "UNCLASSIFIED"
    except (ValueError, TypeError, AttributeError):
        return "UNCLASSIFIED"

def reader(token):
    opener = build_opener(NoRedirect())
    def get(label, url):
        try:
            with opener.open(Request(url, headers={"Authorization": "Bearer " + token}, method="GET"), timeout=25) as response:
                data = json.load(response)
                if not isinstance(data, dict):
                    raise ValueError()
                return data
        except HTTPError as exc:
            print(label + ": HTTP " + str(exc.code))
            if label == "backup metadata" and exc.code == 400:
                try:
                    print("Backup diagnostic: " + classify_backup_error(exc.read(16384)))
                except Exception:
                    print("Backup diagnostic: UNCLASSIFIED")
        except Exception:
            print(label + ": unavailable (details suppressed)")
        return None
    return get

def digest(text):
    return hashlib.sha256(text.replace("\r\n", "\n").encode("utf-8")).hexdigest()

def audit(get, expected, now):
    out = {"project": PROJECT, "database": DB, "runtime_account_expected": SA}
    db = get("database metadata", FS + DB)
    valid = isinstance(db, dict) and db.get("name") == DB and isinstance(db.get("uid"), str) and re.fullmatch(r"[A-Za-z0-9_-]+", db["uid"]) is not None
    out["database_metadata_verified"] = valid
    if valid:
        for key in ("locationId", "type", "databaseEdition", "deleteProtectionState",
                    "pointInTimeRecoveryEnablement", "earliestVersionTime"):
            out[key] = db.get(key)
    release = get("named rules release", RULES + RELEASE)
    prefix = "projects/" + PROJECT + "/rulesets/"
    name = release.get("rulesetName", "") if isinstance(release, dict) else ""
    out["rules_parity"] = "UNVERIFIED"
    if isinstance(release, dict) and isinstance(name, str) and release.get("name") == RELEASE and name.startswith(prefix) and re.fullmatch(r"[A-Za-z0-9_-]+", name[len(prefix):]):
        rules = get("active ruleset", RULES + name)
        files = rules.get("source", {}).get("files", []) if isinstance(rules, dict) and rules.get("name") == name else []
        if len(files) == 1 and files[0].get("name") == "firestore.rules" and isinstance(files[0].get("content"), str):
            out["ruleset"] = name
            out["rules_release_update_time"] = release.get("updateTime")
            out["source_sha256"] = digest(expected)
            out["deployed_sha256"] = digest(files[0]["content"])
            out["rules_parity"] = "MATCH" if out["source_sha256"] == out["deployed_sha256"] else "DIFFERENT"
    schedules = get("backup schedules", FS + DB + "/backupSchedules")
    out["backup_schedule_count"] = len(schedules.get("backupSchedules", [])) if schedules is not None else None
    out["ready_unexpired_backup_count"] = None
    if valid and isinstance(db.get("locationId"), str) and re.fullmatch(r"[a-z0-9-]+", db["locationId"]):
        # Regional backup API accepts an exact unquoted database_uid equality with no spaces.
        backups = get("backup metadata", FS + "projects/" + PROJECT + "/locations/" + db["locationId"] + "/backups?" + urlencode({"filter": 'database_uid=' + db["uid"]}))
        if backups is not None and not backups.get("unreachable") and not backups.get("nextPageToken"):
            ready = []
            for b in backups.get("backups", []):
                if b.get("database") != DB or b.get("databaseUid") != db["uid"] or b.get("state") != "READY":
                    continue
                try:
                    if datetime.fromisoformat(b["expireTime"].replace("Z", "+00:00")) > now:
                        ready.append(b)
                except (ValueError, KeyError, TypeError):
                    continue
            out["ready_unexpired_backup_count"] = len(ready)
            out["latest_ready_snapshot_time"] = max((b.get("snapshotTime", "") for b in ready), default=None)
    keys = get("runtime user-managed key metadata", KEYS)
    out["runtime_user_managed_key_count"] = len(keys.get("keys", [])) if keys is not None and not keys.get("nextPageToken") else None
    out["effective_runtime_iam"] = "REQUIRES_SEPARATE_POLICY_REVIEW"
    out["restore_rehearsal"] = "NOT_PERFORMED"
    out["release_gate"] = "HOLD"
    return out

def self_test():
    uid = "synthetic-db"
    ruleset = "projects/" + PROJECT + "/rulesets/synthetic"
    now = datetime(2026, 12, 13, tzinfo=timezone.utc)
    fixture = {
        FS + DB: {"name": DB, "uid": uid, "locationId": "asia-southeast1"},
        RULES + RELEASE: {"name": RELEASE, "rulesetName": ruleset},
        RULES + ruleset: {"name": ruleset, "source": {"files": [{"name": "firestore.rules", "content": "synthetic"}]}},
        FS + DB + "/backupSchedules": {"backupSchedules": [{}]},
        FS + "projects/" + PROJECT + "/locations/asia-southeast1/backups?" + urlencode({"filter": 'database_uid=' + uid}): {"backups": [
            {"database": DB, "databaseUid": uid, "state": "READY", "expireTime": "2026-12-20T00:00:00Z", "snapshotTime": "2026-12-12T00:00:00Z"},
            {"database": DB, "databaseUid": uid, "state": "READY", "expireTime": "2026-12-01T00:00:00Z"},
            {"database": "other", "databaseUid": uid, "state": "READY", "expireTime": "2026-12-20T00:00:00Z"}]},
        KEYS: {},
    }
    get = lambda label, url: fixture.get(url)
    out = audit(get, "synthetic", now)
    assert out["rules_parity"] == "MATCH" and out["ready_unexpired_backup_count"] == 1 and out["runtime_user_managed_key_count"] == 0
    assert audit(get, "different", now)["rules_parity"] == "DIFFERENT"
    backup_url = FS + "projects/" + PROJECT + "/locations/asia-southeast1/backups?filter=database_uid%3Dsynthetic-db"
    assert backup_url in fixture
    complete_backups = fixture[backup_url]
    fixture[backup_url] = {"backups": [], "unreachable": ["asia-southeast1"]}
    assert audit(get, "synthetic", now)["ready_unexpired_backup_count"] is None
    fixture[backup_url] = {"backups": [], "nextPageToken": "synthetic"}
    assert audit(get, "synthetic", now)["ready_unexpired_backup_count"] is None
    fixture[backup_url] = {"backups": []}
    empty = audit(get, "synthetic", now)
    assert empty["ready_unexpired_backup_count"] == 0 and empty["release_gate"] == "HOLD"
    assert out["release_gate"] == "HOLD" and out["restore_rehearsal"] == "NOT_PERFORMED"
    original_db = fixture[FS + DB]
    for invalid_uid in ("", "bad uid", "x OR y", 'x"', "x=y"):
        fixture[FS + DB] = {**original_db, "uid": invalid_uid}
        calls = []
        def tracked_get(label, url):
            calls.append(label)
            return fixture.get(url)
        invalid = audit(tracked_get, "synthetic", now)
        assert not invalid["database_metadata_verified"] and invalid["ready_unexpired_backup_count"] is None
        assert "backup metadata" not in calls and invalid["release_gate"] == "HOLD"
    fixture[FS + DB] = original_db
    fixture[backup_url] = complete_backups
    assert audit(lambda label, url: None, "synthetic", now)["ready_unexpired_backup_count"] is None
    fixture[RULES + RELEASE]["rulesetName"] = "projects/other/rulesets/synthetic"
    assert audit(get, "synthetic", now)["rules_parity"] == "UNVERIFIED"
    assert classify_backup_error(b'{"error":{"details":[{"reason":"BILLING_DISABLED"}]}}') == "BILLING_RESTRICTION"
    assert classify_backup_error(b'{"error":{"message":"Invalid filter: synthetic sensitive value"}}') == "POSSIBLE_FILTER_REJECTION"
    assert classify_backup_error(b'{"error":{"message":"Not supported for shared quota"}}') == "POSSIBLE_FEATURE_RESTRICTION"
    assert classify_backup_error(b'{"error":{"message":"Enable billing first"}}') == "POSSIBLE_BILLING_RESTRICTION"
    assert classify_backup_error(b'{"error":{"status":"INVALID_ARGUMENT","message":"synthetic value"}}') == "INVALID_ARGUMENT_UNCLASSIFIED"
    assert classify_backup_error(b'not JSON') == "UNCLASSIFIED"
    assert classify_backup_error(b'{"error":{"details":null}}') == "UNCLASSIFIED"
    print("Synthetic metadata audit tests passed; no network calls.")

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return 0
    token = os.environ.get("POS_AUDIT_TOKEN", "")
    if not token:
        print("Missing approved short-lived audit token.")
        return 2
    expected = (Path(__file__).resolve().parent.parent / "firestore.rules").read_text(encoding="utf-8")
    out = audit(reader(token), expected, datetime.now(timezone.utc))
    print(json.dumps(out, indent=2))
    complete = out["database_metadata_verified"] and out["rules_parity"] in ("MATCH", "DIFFERENT") and all(out[k] is not None for k in ("backup_schedule_count", "ready_unexpired_backup_count", "runtime_user_managed_key_count"))
    return 0 if complete and out["rules_parity"] == "MATCH" and out["ready_unexpired_backup_count"] > 0 and out["runtime_user_managed_key_count"] == 0 else 1

if __name__ == "__main__":
    sys.exit(main())
