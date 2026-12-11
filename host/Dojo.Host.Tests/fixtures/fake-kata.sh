#!/usr/bin/env sh
# Fake kata CLI for the agent runs tests (Kata's own fixture is the model: kata repo, dotnet/tests/.../fake-kata.sh).
# A run's behaviour is its run-spec's task, so tests running side by side never share a mode:
#   ask        : asks one question (ask_user), waits for `answer q1 <json>`, echoes ask.answered, completes
#   permission : asks for a permission (approve_tool), waits for `decide p1 allow|deny [reason]`, completes
#   say        : waits for `say <id> <json-string>`, emits message.sent, completes
#   cancel     : waits for `cancel`, emits run.cancelled, exits 130
#   anything else completes at once
cmd="$1"
# `kata changes <verb> <folder> ...` (the repository changes API) answers with the folder and words it was given, so a
# test sees which work tree the host chose; `set ... reject-plan` is refused the way Kata refuses an edit not offered.
if [ "$cmd" = "changes" ]; then
  verb="$2"
  case "$verb" in
    ready) echo '{"kind":"ready","pluginDir":"/tmp/hoshin","version":"3.0.0","runtime":"node","git":true,"gh":true}' ;;
    repo) printf '{"root":"%s","branch":"main","systems":[]}\n' "$3" ;;
    show) printf '{"root":"%s","system":"%s","change":"%s"}\n' "$3" "$4" "$5" ;;
    set)
      if [ "$6" = "reject-plan" ]; then echo "error: the change does not offer reject-plan" >&2; exit 1; fi
      printf '{"root":"%s","edit":"%s"}\n' "$3" "$6" ;;
    check) echo '[]' ;;
    delete) printf '{"root":"%s","branch":"main","systems":[],"deleted":"%s/%s"}\n' "$3" "$4" "$5" ;;
    context) printf '[{"system":"demo","root":"%s","policies":null,"repositories":[]}]\n' "$3" ;;
    diff) printf '{"root":"%s","system":"%s","change":"%s","files":[]}\n' "$3" "$4" "$5" ;;
    runspec) printf '{"workdir":"%s","task":"/hoshin:intent","jiraEnabled":"%s","jiraEmail":"%s"}\n' "$3" "${KATA_JIRA_ENABLED:-}" "${KATA_JIRA_EMAIL:-}" ;;
    ticket)
      sub="$3"
      case "$sub" in
        status)
          enabled=false
          if [ "${KATA_JIRA_ENABLED:-0}" = "1" ]; then enabled=true; fi
          printf '{"enabled":%s,"systems":[{"system":"demo","host":"https://acme.atlassian.net","project":"SHOP","hasToken":true}],"unconfigured":[],"problems":[]}\n' "$enabled" ;;
        show)
          printf '{"key":"%s","summary":"Sample ticket %s","description":"Ticket body","issueType":"Story","status":"To Do","url":"https://acme.atlassian.net/browse/%s","fields":[],"system":"%s","jiraEnabled":"%s","jiraEmail":"%s"}\n' "$6" "$6" "$6" "$5" "${KATA_JIRA_ENABLED:-}" "${KATA_JIRA_EMAIL:-}" ;;
        transitions)
          printf '[{"id":"21","name":"Start work","to":"In Progress"},{"id":"31","name":"Done","to":"Done"}]\n' ;;
        move)
          printf '{"key":"%s","summary":"Sample ticket %s","description":"Ticket body","issueType":"Story","status":"In Progress","url":"https://acme.atlassian.net/browse/%s","fields":[],"movedBy":"%s"}\n' "$6" "$6" "$6" "$7" ;;
        whoami)
          printf '"Alex Rivera (%s)"\n' "${KATA_JIRA_EMAIL:-pat}" ;;
        site)
          enabled=false
          if [ "${KATA_JIRA_ENABLED:-0}" = "1" ]; then enabled=true; fi
          host=""; project="null"
          shift 5
          while [ $# -gt 0 ]; do
            case "$1" in
              --host) host="$2"; shift 2 ;;
              --project) project="\"$2\""; shift 2 ;;
              *) shift ;;
            esac
          done
          printf '{"enabled":%s,"systems":[{"system":"demo","host":"%s","project":%s,"hasToken":false}],"unconfigured":[],"problems":[]}\n' "$enabled" "$host" "$project" ;;
        login)
          token=$(cat)
          host=""
          shift 3
          while [ $# -gt 0 ]; do
            case "$1" in
              --host) host="$2"; shift 2 ;;
              *) shift ;;
            esac
          done
          saved=false
          if [ -n "$token" ]; then saved=true; fi
          printf '{"host":"%s","saved":%s,"tokenLength":%d}\n' "$host" "$saved" "${#token}" ;;
        *) echo "error: unknown ticket verb $sub" >&2; exit 2 ;;
      esac ;;
    *) echo "error: unknown verb $verb" >&2; exit 2 ;;
  esac
  exit 0
fi
if [ "$cmd" = "catalog" ]; then
  echo '[{"kind":"skill","name":"sample-skill","source":"project","description":"Clearly marked sample","path":"/tmp/sample"}]'
  exit 0
fi

task=$(sed -n 's/.*"task"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$2" | head -n 1)

if [ "$cmd" = "preview" ]; then
  echo '{"items":[{"id":"project:skill:sample-skill","kind":"skill","source":"project","name":"sample-skill","detail":"Clearly marked sample","path":null,"brought_by":null,"lock":null,"off":false,"goes_off_with":[]}],"settings":{},"env":[],"missing":[],"problems":[],"empty_room":true}'
  exit 0
fi

if [ "$cmd" = "validate" ]; then
  if [ -z "$task" ]; then echo "error: task is required" >&2; exit 1; fi
  echo "ok: $2 valid"
  exit 0
fi

echo '{"type":"run.started","spec":"test","model":"sonnet","workdir":".","isolation":"none"}'
nobody='{"type":"run.error","message":"nobody answered","exit_code":123,"cost_usd":null,"duration_ms":10}'
case "$task" in
  ask)
    echo '{"type":"ask.requested","id":"q1","questions":[{"kind":"select","header":"Auth","question":"Which auth scheme?","options":[{"label":"JWT"},{"label":"OAuth"}],"multi_select":false,"optional":false}]}'
    if ! IFS= read -r line; then echo "$nobody"; exit 123; fi
    verb=${line%% *}; rest=${line#* }; id=${rest%% *}; payload=${rest#* }
    if [ "$verb" != "answer" ] || [ "$id" != "q1" ]; then echo "$nobody"; exit 123; fi
    printf '%s\n' "{\"type\":\"ask.answered\",\"id\":\"q1\",\"answers\":$payload}"
    ;;
  permission)
    echo '{"type":"permission.requested","id":"p1","tool":"Bash","input_summary":"rm -rf build"}'
    if ! IFS= read -r line; then echo "$nobody"; exit 123; fi
    verb=${line%% *}; rest=${line#* }; id=${rest%% *}; rest=${rest#"$id"}; rest=${rest# }; decision=${rest%% *}
    if [ "$verb" != "decide" ] || [ "$id" != "p1" ]; then echo "$nobody"; exit 123; fi
    if [ "$decision" = "allow" ]; then allow=true; else allow=false; fi
    printf '%s\n' "{\"type\":\"permission.decided\",\"id\":\"p1\",\"tool\":\"Bash\",\"input_summary\":\"rm -rf build\",\"allow\":$allow,\"decided_by\":\"operator\"}"
    ;;
  say)
    if ! IFS= read -r line; then echo "$nobody"; exit 123; fi
    verb=${line%% *}; rest=${line#* }; id=${rest%% *}; payload=${rest#* }
    printf '%s\n' "{\"type\":\"message.sent\",\"id\":\"$id\",\"text\":$payload,\"sent_at\":1790000000000}"
    ;;
  cancel)
    while IFS= read -r line; do
      if [ "$line" = "cancel" ]; then
        echo '{"type":"run.cancelled","exit_code":130,"cost_usd":null,"duration_ms":50}'
        exit 130
      fi
    done
    exit 0
    ;;
esac
echo '{"type":"run.completed","exit_code":0,"is_error":false,"num_turns":1,"cost_usd":0.01,"duration_ms":100,"result":"done"}'
exit 0
