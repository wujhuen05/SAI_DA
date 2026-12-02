const messages = {
  assignment: '사이:다에 새 업무가 배정됐어요. 자세한 내용은 사이:다에 로그인해 주세요.',
  deadline: '사이:다에 업무 마감 알림이 있어요. 자세한 내용은 사이:다에 로그인해 주세요.',
  project: '사이:다에 프로젝트 일정 알림이 있어요. 자세한 내용은 사이:다에 로그인해 주세요.',
  letter: '사이:다에 새로운 마음의 편지가 도착했어요. 내용을 확인하려면 사이:다에 로그인해 주세요.'
};

class KakaoMessageError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function buildKakaoMemoTemplate(category, appOrigin) {
  const text = messages[category];
  if (!text) throw new KakaoMessageError('KAKAO_MESSAGE_CATEGORY_UNSUPPORTED');

  let loginUrl;
  try {
    loginUrl = new URL('/login', appOrigin).toString();
  } catch {
    throw new KakaoMessageError('APP_ORIGIN_INVALID');
  }
  const parsedUrl = new URL(loginUrl);
  if (parsedUrl.protocol !== 'https:' && parsedUrl.hostname !== 'localhost') {
    throw new KakaoMessageError('APP_ORIGIN_INVALID');
  }

  return {
    object_type: 'text',
    text,
    link: { web_url: loginUrl, mobile_web_url: loginUrl },
    button_title: '사이:다 로그인'
  };
}

function createKakaoMessageAdapter({
  fetchImpl = fetch,
  isEnabled = () => process.env.KAKAO_MESSAGE_ENABLED === 'true',
  appOrigin = process.env.APP_ORIGIN || 'http://localhost:3000'
} = {}) {
  return {
    async sendToMe({ accessToken, scopes, category }) {
      if (!isEnabled()) throw new KakaoMessageError('KAKAO_MESSAGE_SENDING_DISABLED');
      if (typeof accessToken !== 'string' || !accessToken) {
        throw new KakaoMessageError('KAKAO_ACCESS_TOKEN_REQUIRED');
      }
      if (!Array.isArray(scopes) || !scopes.includes('talk_message')) {
        throw new KakaoMessageError('KAKAO_MESSAGE_CONSENT_REQUIRED');
      }

      const body = new URLSearchParams({
        template_object: JSON.stringify(buildKakaoMemoTemplate(category, appOrigin))
      });
      const response = await fetchImpl('https://kapi.kakao.com/v2/api/talk/memo/default/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8'
        },
        body,
        signal: AbortSignal.timeout(10000)
      });

      let result;
      try {
        result = await response.json();
      } catch {
        throw new KakaoMessageError('KAKAO_MESSAGE_RESPONSE_INVALID');
      }
      if (response.status === 401) throw new KakaoMessageError('KAKAO_ACCESS_TOKEN_EXPIRED');
      if (response.status === 403) throw new KakaoMessageError('KAKAO_MESSAGE_CONSENT_REQUIRED');
      if (!response.ok || result.result_code !== 0) {
        throw new KakaoMessageError('KAKAO_MESSAGE_SEND_FAILED');
      }
      return { sent: true };
    },

    async sendToFriend() {
      throw new KakaoMessageError('KAKAO_FRIEND_SEND_PERMISSION_REQUIRED');
    }
  };
}

module.exports = {
  KakaoMessageError,
  buildKakaoMemoTemplate,
  createKakaoMessageAdapter
};
