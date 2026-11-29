export const DEFAULT_PRIVACY_POLICY = `{기관명}(이하 “기관”)은 개인정보 보호법 등 관계 법령을 준수하며 다음과 같이 개인정보를 처리합니다.

1. 처리하는 개인정보
• 챗봇 상담: 선택한 사업, 질문과 같은 대화에서 주고받은 내용, 챗봇 답변, 답변 근거·유형·검토 상태, 상담 일시, 대화를 묶는 임의 번호와 대화 순서
• 관리자 계정: 아이디, 암호화된 비밀번호, 담당 사업과 권한, 계정 생성·수정 일시
• 이용 제한: 비로그인 이용자의 일일 질문 횟수를 제한하기 위한 IP 주소의 해시값, 날짜와 질문 횟수. 상담기록에는 IP 원문을 저장하지 않습니다.
• 관리자 보안: 로그인 시도 제한을 위한 IP·계정 식별자의 해시값, 시도 횟수와 만료 시각. 보안 로그에는 로그인·자료 내보내기 결과, 요청 식별자, 시각과 성공한 로그인 계정의 내부 식별자가 포함될 수 있으며 비밀번호나 API 키를 기록하지 않습니다.
• AI 사용 통계: 호출 시각, 모델, 호출 목적, 응답 상태, 토큰 수와 예상 비용. 이 통계에는 질문과 답변 원문을 저장하지 않습니다.
• 이용자는 이름, 연락처, 주민등록번호, 상세주소, 계좌번호 등 개인을 식별할 수 있는 정보를 입력하지 않아야 합니다. 질문과 대화 이력의 주민·외국인등록번호, 운전면허·여권번호, 전화번호와 이메일의 일부 정형 패턴은 외부 AI 전송 전에 가리며, 새 질문은 가린 상태로 상담기록에 저장합니다. 모든 개인정보를 자동으로 찾아내는 기능은 아닙니다.

2. 처리 목적과 보유기간
• 챗봇 상담 정보는 질문 분석, 답변 제공, 상담 품질 확인을 위해 처리하며 상담일로부터 365일 보관을 기준으로 만료 대상을 삭제합니다. 서비스 이용·관리자의 상담내역 조회 시와 기관이 설정한 정기 작업에서 삭제를 실행합니다. 정기 작업의 설정과 실행 상태에 따라 삭제 시점에 차이가 있을 수 있습니다.
• 관리자 계정 정보는 본인 확인과 권한 관리를 위해 계정 삭제 시까지 보관합니다.
• IP 해시값과 일일 질문 횟수는 이용 제한에 사용하며, 다음 날짜의 질문을 처리할 때 이전 날짜 기록을 정리합니다. AI 사용 통계는 비용 확인과 운영 점검에 사용하며 상담기록과 별도로 관리합니다.
• 로그인 시도 제한 기록은 15분 단위로 사용하고 다음 로그인 요청에서 만료 기록을 정리합니다. 보안 로그의 보관·삭제는 기관의 서버 로그 운영 설정을 따릅니다.
• 상담기록 삭제나 보유기간에 대한 문의는 아래 개인정보 문의 창구로 접수할 수 있습니다.

3. 개인정보 처리 위탁 및 국외 이전
• 서비스 운영에 필요한 웹서버, 데이터베이스와 파일 저장소를 사용합니다. 각 서비스의 실제 저장 지역과 수탁자에 관한 사항은 아래 개인정보 문의 창구에서 확인할 수 있습니다.
• 연결된 외부 AI API: 질문 분석과 답변 생성을 위해 이용자의 질문, 같은 대화의 이전 질문·답변, 선택한 사업과 공통으로 사용하는 활성 자료, 답변 설정과 담당자 연락처가 암호화된 통신으로 전송될 수 있습니다. 승인 FAQ로 바로 답변하는 경우에는 해당 답변을 위한 외부 AI 호출을 하지 않습니다.
• 관리자 기능에서는 자료 분석·충돌 확인·상담 재분류를 위한 자료와 상담 내용이 전송될 수 있습니다. 관리자 운영 안내에서는 현재 계정의 조회 권한에 따라 관리자 아이디·권한·운영 통계·반복 질문 등이 전송될 수 있습니다.
• 외부 AI의 처리 국가, 보관·삭제와 모델 학습 이용 조건은 실제 연결한 공급사와 기관의 계약·설정에 따라 달라집니다. 요청의 응답 저장 비활성화 설정만으로 공급사의 모든 로그 보관이 중단되는 것은 아닙니다.
• 국외 이전을 원하지 않는 이용자는 챗봇을 사용하지 않고 해당 사업 담당자에게 전화나 이메일로 문의할 수 있습니다.

4. 제3자 제공
기관은 정보주체의 동의 또는 법률상 근거가 있는 경우를 제외하고 개인정보를 제3자에게 제공하지 않습니다.

5. 이용자의 권리
이용자는 개인정보의 열람, 정정·삭제, 처리정지와 동의 철회를 요구할 수 있습니다. 아래 개인정보 문의 창구에 상담 일시, 선택한 사업, 요청 내용을 알려 주세요. 기관이 해당 기록을 확인하는 데 필요한 최소한의 정보를 추가로 요청할 수 있습니다. 주민등록번호나 계좌번호 등 불필요한 정보는 보내지 마세요.

6. 보호조치 및 쿠키
기관은 접근권한 관리, 비밀번호 암호화, 전송구간 암호화와 접근통제 등 안전성 확보조치를 시행합니다. AI가 생성한 답변은 등록자료의 출처·페이지와 판정값을 서버에서 다시 확인하며, 최종 선정·지급 등 사람의 판단이 필요한 사항은 담당자 확인을 안내합니다. 일반 이용자를 광고 목적으로 추적하는 쿠키는 사용하지 않으며, 관리자 화면은 로그인 유지를 위한 필수 쿠키를 최대 12시간 사용합니다.

7. 개인정보 문의
담당 부서: {개인정보담당부서}
연락처: {연락처}
접수 내용: 개인정보 열람·정정·삭제·처리정지 요청 및 고충처리
개인정보 침해 상담은 개인정보침해신고센터(국번 없이 118) 또는 개인정보분쟁조정위원회(1833-6972)를 이용할 수 있습니다.`;

export function resolvePrivacyPolicy(content: string | null | undefined, organizationName: string, contact: string) {
  return (content?.trim() || DEFAULT_PRIVACY_POLICY)
    .replaceAll("{기관명}", organizationName.trim() || "기관")
    .replaceAll("{개인정보담당부서}", "기관 개인정보 담당부서")
    .replaceAll("{연락처}", contact.trim() || "기관 개인정보 담당부서");
}

const INQUIRY_SECTION = /(^|\n)7\. 개인정보 문의[^\S\n]*\n([\s\S]*?)(?=\n\d+\.\s|$)/;

export function privacyInquiryFields(content: string) {
  const section = content.match(INQUIRY_SECTION)?.[2] || "";
  const department = section.match(/^담당 부서:[^\S\n]*([^\n]*)/m)?.[1]?.trim() || "";
  const contact = section.match(/^연락처:[^\S\n]*([^\n]*)/m)?.[1]?.trim() || "";
  return {
    department: department === "{개인정보담당부서}" ? "" : department,
    contact: contact === "{연락처}" ? "" : contact,
  };
}

export function applyPrivacyInquiry(content: string, department: string, contact: string) {
  const line = (value: string, limit: number) => value.replace(/[\r\n\u0000-\u001f]/g, " ").trim().slice(0, limit);
  const section = `7. 개인정보 문의\n담당 부서: ${line(department, 100) || "{개인정보담당부서}"}\n연락처: ${line(contact, 200) || "{연락처}"}\n접수 내용: 개인정보 열람·정정·삭제·처리정지 요청 및 고충처리\n개인정보 침해 상담은 개인정보침해신고센터(국번 없이 118) 또는 개인정보분쟁조정위원회(1833-6972)를 이용할 수 있습니다.\n`;
  const current = content.trim() || DEFAULT_PRIVACY_POLICY;
  return INQUIRY_SECTION.test(current)
    ? current.replace(INQUIRY_SECTION, (_match, prefix: string) => prefix + section)
    : `${current}\n\n${section}`;
}

export type PrivacyRuntimeState = {
  server: string;
  region?: string;
  apiProvider: "Google" | "OpenAI" | "Microsoft Azure OpenAI" | "Anthropic" | "연결되지 않음";
  apiModel?: string;
};

export function refreshPrivacyPolicyDraft(content: string, state: PrivacyRuntimeState) {
  const current = content.trim() || DEFAULT_PRIVACY_POLICY;
  const location = state.region ? `${state.server}(${state.region})` : state.server;
  const ai = state.apiProvider === "연결되지 않음"
    ? "• AI API: 현재 연결된 외부 AI API가 없습니다. API가 연결되면 질문과 사업 자료가 답변 생성을 위해 해당 공급자에게 전송될 수 있으므로 방침을 다시 새로고침해야 합니다."
    : `• ${state.apiProvider} API${state.apiModel ? `(${state.apiModel})` : ""}: 질문 분석과 답변 생성을 위해 이용자의 질문, 같은 대화의 이전 질문·답변, 선택한 사업과 공통으로 사용하는 활성 자료, 답변 설정과 담당자 연락처가 암호화된 통신망을 통해 전송될 수 있습니다. 승인 FAQ로 바로 답변할 때에는 해당 답변을 위한 외부 AI 호출을 하지 않습니다.`;
  const openAi = state.apiProvider === "OpenAI"
    ? "\n• OpenAI API 요청에는 응답 저장을 비활성화하는 설정(store: false)을 사용합니다. API 입력과 출력의 처리·보관은 OpenAI의 적용 정책을 따릅니다."
    : state.apiProvider === "Microsoft Azure OpenAI"
    ? "\n• Microsoft Azure OpenAI API 요청에는 응답 저장을 비활성화하는 설정(store: false)을 사용합니다. AI 처리 지역은 배포 유형에 따르며, Global Standard 배포는 한국 중부 리소스를 사용하더라도 요청이 한국 외 Azure 지역에서 처리될 수 있습니다. 입력과 출력의 처리·보관은 Microsoft Azure의 적용 정책과 기관의 계약·설정에 따릅니다."
    : "";
  const section = `3. 개인정보 처리 위탁 및 국외 이전\n• 서비스 운영 서버: ${location} 환경을 사용합니다. 데이터베이스와 파일 저장소의 지역은 웹서버 지역과 다를 수 있으며 별도로 확인해야 합니다.\n${ai}${openAi}\n• 관리자 기능에서는 자료 분석·충돌 확인·상담 재분류를 위한 자료와 상담 내용이 전송될 수 있습니다. 관리자 운영 안내에서는 현재 계정의 조회 권한에 따라 관리자 아이디·권한·운영 통계·반복 질문 등이 전송될 수 있습니다.\n• 처리 국가, 보관·삭제와 모델 학습 이용 조건은 실제 공급사와 기관의 계약·설정에 따릅니다. 응답 저장 비활성화 설정만으로 모든 로그 보관이 중단되는 것은 아닙니다.\n• 국외 이전을 원하지 않는 이용자는 챗봇을 사용하지 않고 해당 사업 담당자에게 전화나 이메일로 문의할 수 있습니다.\n`;
  const sectionPattern = /3\. 개인정보 처리 위탁 및 국외 이전[\s\S]*?(?=\n4\.\s)/;
  return sectionPattern.test(current) ? current.replace(sectionPattern, section) : `${current}\n\n${section}`;
}
