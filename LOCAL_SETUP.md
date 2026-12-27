# ICD-ACI 로컬 실행

웹 코드는 [icd-aci의 6cc07d7](https://github.com/shchooii/icd-aci/tree/6cc07d70a0eddb84ca53e4723a25e75cc32e9363)을 기준으로 확인했다. 이 스크립트는 개인 컴퓨터에서 실행하며 SSH로 원격 서버의 기존 `server/demo.sh`를 호출한다. 웹 배포와 모델 설치는 변경하지 않는다.

개인 컴퓨터에서 OpenSSH 설정에 등록한 별칭 또는 계정과 호스트를 지정한다. SSH 포트는 기존 SSH 설정을 따르며 필요하면 `ICD_ACI_SSH_PORT`로 지정한다.

```sh
export ICD_ACI_SSH=your-ssh-alias
sh icd-aci.sh check
sh icd-aci.sh
```

기존 데모 설치 위치인 `~/icd-tts/web/icd-example-main`을 먼저 확인하고, 없으면 `~/icd-aci`를 찾는다. 기존 `server/demo.env`와 모델 시작·정지 스크립트를 서버에 둔다. 공개 저장소만 새로 복제한 서버에는 별도 모델 설정이 필요하다. 점검 모드는 모델을 시작하지 않으며 GPU 여유나 추론 성공을 보장하지 않는다.

모델 준비 후 [한국어 데모](http://127.0.0.1:8765/demo) 또는 [영문 데모](http://127.0.0.1:8765/demo_en)를 연다. 창에서 Ctrl+C를 누르면 해당 세션의 전경 실행이 끝난다. 서버가 이미 켜져 있다면 `sh icd-aci.sh tunnel`을 쓴다. 터널만 닫는 경우 서버는 계속 동작한다.

서버별 주소와 사용자 설정은 로컬에만 둔다. 외부에 전달할 때는 접속 정보가 없는 이 원본을 사용한다.
