#!/bin/sh
# Local client for shchooii/icd-aci. No model, note or credential is copied.
set -eu
target=${ICD_ACI_SSH:-}
mode=${1:-run}
usage() {
    cat <<'HELP'
sh icd-aci.sh [check|run|tunnel]
  check   원격 설정과 데모 상태 확인. 모델을 시작하지 않습니다.
  run     데모와 SSH 터널을 함께 시작합니다. 기본 동작입니다.
  tunnel  이미 실행 중인 데모에 터널만 연결합니다.
ICD_ACI_SSH 에 SSH 별칭 또는 계정@호스트, ICD_ACI_SSH_PORT 에 SSH 포트를 지정할 수 있습니다.
HELP
}
die() { printf '%s\n' "$1" >&2; exit 2; }
[ "$#" -le 1 ] || { usage; exit 2; }
case "$mode" in
    check|run|tunnel) ;;
    help|-h|--help) usage; exit 0 ;;
    *) usage; exit 2 ;;
esac
case "$target" in
    ''|-*|*[!a-zA-Z0-9_.@-]*) die 'ICD_ACI_SSH에 SSH 별칭 또는 계정@호스트를 지정하세요.' ;;
esac
set -- -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o ConnectTimeout=15
if [ -n "${ICD_ACI_SSH_PORT:-}" ]; then
    case "$ICD_ACI_SSH_PORT" in *[!0-9]*) die 'SSH 포트는 정수로 지정하세요.' ;; esac
    [ "$ICD_ACI_SSH_PORT" -gt 0 ] && [ "$ICD_ACI_SSH_PORT" -le 65535 ] || die 'SSH 포트 범위를 확인하세요.'
    set -- "$@" -p "$ICD_ACI_SSH_PORT"
fi
if [ "$mode" != check ]; then
    set -- "$@" -L 127.0.0.1:8765:127.0.0.1:8765
    printf '%s\n' '준비 후 브라우저에서 http://127.0.0.1:8765/demo 를 여세요.' '이 창을 열어 두세요. Ctrl+C로 종료합니다.'
fi
if [ "$mode" = tunnel ]; then
    exec ssh "$@" -N "$target"
fi
# The payload is static. Local host/user/port values only go to OpenSSH.
remote=$(cat <<'REMOTE'
set -eu
dir="$HOME/icd-tts/web/icd-example-main"
if [ ! -f "$dir/server/demo.sh" ]; then
    dir="$HOME/icd-aci"
fi
cd "$dir" 2>/dev/null && test -r server/demo.sh || {
    echo "서버의 ~/icd-tts/web/icd-example-main 또는 ~/icd-aci 에서 server/demo.sh를 찾지 못했습니다." >&2
    exit 3
}
echo "데모 경로 $PWD"
for f in demo.env demo_foreground.py icd_demo_server.py system_prompt_extract.txt system_prompt_aci132.txt; do
    [ -r "server/$f" ] || { echo "서버 설정 또는 파일이 없습니다. server/$f" >&2; exit 4; }
done
# Check the two simple model hooks used by the original server installation.
# Never print configuration values. demo.sh reads its own config when it runs.
for key in ICD_DEMO_MODEL_START_CMD ICD_DEMO_MODEL_STOP_CMD; do
    hook=$(sed -n "s/^$key=//p" server/demo.env | tr -d "'\"")
    case "$hook" in
        "sh /"*)
            file=${hook#sh }
            case "$file" in *" "*) continue ;; esac
            [ -r "$file" ] || { echo "서버에서 $key 에 지정한 모델 스크립트를 찾지 못했습니다." >&2; exit 5; }
            ;;
    esac
done
if [ "$mode" = check ]; then
    exec sh server/demo.sh status
fi
exec sh server/demo.sh run
REMOTE
)
if [ "$mode" = check ]; then
    exec ssh "$@" -T "$target" "mode=check
$remote"
else
    exec ssh "$@" -tt "$target" "mode=run
$remote"
fi
