# ICD-ACI 로컬 실행

개인 컴퓨터에서 스크립트를 실행하면 SSH로 원격 서버의 기존 `server/demo.sh`를 호출한다. 파일 동기화, 웹 배포, 모델 설치는 수행하지 않는다.

개인 컴퓨터에서 OpenSSH 설정에 등록한 별칭 또는 계정과 호스트를 지정한다. SSH 포트는 기존 SSH 설정을 따르며 필요하면 `ICD_ACI_SSH_PORT`로 지정한다.

```sh
export ICD_ACI_SSH=your-ssh-alias
sh icd-aci.sh check
sh icd-aci.sh
```

기존 데모 설치 위치인 `~/icd-tts/web/icd-example-main`을 먼저 확인하고, 없으면 `~/icd-aci`를 찾는다. 기존 `server/demo.env`와 모델 시작·정지 스크립트를 서버에 둔다. 공개 저장소만 새로 복제한 서버에는 별도 모델 설정이 필요하다. 점검 모드는 모델을 시작하지 않으며 GPU 여유나 추론 성공을 보장하지 않는다.

모델 준비 후 [한국어 데모](http://127.0.0.1:8765/demo) 또는 [영문 데모](http://127.0.0.1:8765/demo_en)를 연다. 창에서 Ctrl+C를 누르면 해당 세션의 전경 실행이 끝난다. 서버가 이미 켜져 있다면 `sh icd-aci.sh tunnel`을 쓴다. 터널만 닫는 경우 서버는 계속 동작한다.

서버별 주소와 사용자 설정은 로컬에만 둔다. 외부에 전달할 때는 접속 정보가 없는 이 원본을 사용한다.

## 서버 코드와 예시 화면 업데이트

- `check`가 출력한 실제 데모 경로에 서버 코드와 HTML 네 파일, `review.js`, `review.css`를 같은 버전으로 설치한다. 기존 `server/demo.env`와 모델 시작·정지 스크립트는 보존한다.
- 실시간 검증은 서버에만 `server/verifier.env`를 추가한 뒤 데모를 다시 시작한다. [검증기 설정](server/README.md#검증을-켜는-방법)을 따른다. 서버에서 `sh server/demo.sh status`로 E-R-G-V와 검증 모델 준비 상태를 확인한다.
- 기존 ACI-BENCH 예시는 모델 없이 `index_kr.html` 또는 `index_en.html`에서 볼 수 있다. [서버의 예시 화면](http://127.0.0.1:8765/)에서 ‘기존 제안 검증’을 누르면 ERGV 서버가 저장된 제안에 검증만 실행한다.
