// 서버가 없을 때 쓰는 가짜 응답. 화면 개발·시험용이며, 실제 대답은 류연주 님 서버(OpenAI)가 만든다.
// 서버와 똑같은 형식 { text, actions, hint_level, user_text } 를 돌려준다.

const q = (s) => `'${s}'`;

export function mockReply(p) {
  const n = p.next_step;
  const target = n ? (n.position ? `${n.position}의 ${q(n.label)} 버튼` : `${q(n.label)} 버튼`) : null;
  const level = p.hint_level || 1;
  const say = (text, extra = {}) => ({ text, actions: [], hint_level: level, user_text: p.user_said || null, ...extra });

  switch (p.event) {
    case 'session_start':
      return say(p.mode === 'help'
        ? `오늘은 이렇게 해 볼 거예요. ${p.goal}. 화면 아무 곳이나 누르면 시작해요.`
        : '실전 모드예요. 이번엔 혼자 해 보세요. 다 끝나면 같이 돌아봐요.');

    case 'idle': {
      const next = Math.min(3, level + 1);
      if (level <= 1) return say(`화면을 계속 안 누르면 처음 화면으로 돌아가요. 지금은 ${q(p.screen_title || '시작')} 화면인데, 무엇을 누르면 될까요?`, { hint_level: next });
      if (level === 2 || !n) return say(target ? `${target}을 눌러 보세요.` : '천천히 화면을 살펴보세요.', { hint_level: next });
      return say(`깜빡이는 ${q(n.label)} 버튼을 눌러 보세요.`, { hint_level: 3, actions: [{ type: 'highlight', id: n.id }] });
    }

    case 'wrong_press': {
      const w = p.wrong_press || {};
      const msg = {
        choose_first: '먼저 필요한 것을 하나 이상 골라 주세요.',
        home: '그 버튼은 처음 화면으로 가는 버튼이에요. 다시 해 볼까요?',
        soldout: `${q(w.label)}은 지금 품절이라 눌러도 안 돼요. 다른 메뉴를 골라 볼까요?`,
        hours: `${q(w.label)}은 지금 파는 시간이 아니에요.`,
        not_in_goal: `${q(w.label)}을 담으셨어요. 오늘 연습에는 없는 메뉴라서, 나중에 주문 내역에서 빼시면 돼요.`,
        first_page: '여기가 첫 쪽이에요. 더 앞으로 갈 수 없어요.',
        last_page: '여기가 마지막 쪽이에요.',
        empty_cart: '먼저 메뉴를 하나 담아야 주문할 수 있어요.',
        taken: '그 자리는 이미 다른 사람이 예약했어요. 하얀 빈자리를 골라 주세요.',
        same_station: '출발역과 같은 역은 고를 수 없어요.',
      }[w.reason] || `그 버튼은 지금 누를 수 없어요.${target ? ` ${target}을 눌러 보세요.` : ''}`;
      return say(msg);
    }

    case 'popup': {
      const b = p.popup?.buttons || [];
      return say(`${q(p.popup?.text || '')} 하고 묻는 거예요. 필요 없으시면 ${q(b[1] || '괜찮아요')}를 눌러 주세요.`);
    }

    case 'timeout_reset':
      return say('30초 동안 아무것도 안 누르셔서 처음 화면으로 돌아갔어요. 어르신 잘못 아니에요. 다시 해 볼까요?', { hint_level: 1 });

    case 'user_speech': {
      const t = (p.user_said || '').replace(/\s/g, '');
      if (p.phase === 'review') return say('말씀해 주셔서 고마워요. 다음엔 도움 모드로 그 부분만 다시 연습해 봐요.');
      if (/세트/.test(t)) return say('세트는 버거에 감자튀김이랑 음료가 같이 나오는 거예요. 단품은 버거만 나와요.');
      if (/포장|테이크/.test(t)) return say('포장은 가지고 가는 거예요. 매장은 여기서 드시는 거고요.');
      if (/카드/.test(t)) return say('카드를 먼저 눌러서 집고, 카드 꽂는 곳을 누르면 돼요.');
      if (/경로/.test(t)) return say('경로는 만 65세 이상 할인이에요. 인원 화면에서 경로 칸의 더하기를 누르면 돼요.');
      if (/처음/.test(t)) return say("처음부터 하시려면 왼쪽 아래 '처음으로' 버튼을 누르시면 돼요.");
      return say(target ? `지금은 ${q(p.screen_title || '시작')} 화면이에요. ${target}을 눌러 보세요.` : '천천히 화면을 살펴보세요. 궁금한 걸 물어보셔도 돼요.');
    }

    case 'goal_done':
      return say(p.result?.ok
        ? '혼자 끝까지 하셨어요! 정말 잘하셨어요.'
        : `끝까지 하셨어요! 다만 ${p.result?.mismatches?.[0] || '주문 내용이 조금 달라요'}. 다음엔 그 부분만 다시 해 봐요.`);

    case 'session_log': {
      const s = p.session_log?.stuck_points?.[0];
      const first = p.session_log?.result === '완료' ? '혼자서 끝까지 하셨어요!' : '끝까지 해 내셨어요!';
      return say(s ? `${first} ${q(s.screen)}에서 ${s.sec}초 정도 고민하셨네요. 거기서 어떤 게 헷갈리셨어요?`
        : `${first} 막힌 곳 없이 잘하셨어요. 다음엔 더 어려운 연습을 해 볼까요?`);
    }

    case 'launcher_speech':
      return say('', { user_text: p.user_said || '' });

    case 'launcher_chat': {
      const c = (p.visible_buttons || []).find((b) => b.detail && (p.user_said || '').includes(b.label));
      if (c) return say(`${q(c.label)}에는 "${c.detail}"라고 적혀 있어요.`);
      return say('카페, 햄버거 가게, 기차표 중에서 골라 연습할 수 있어요. 화면의 큰 버튼을 눌러도 돼요.');
    }

    default:
      return say('');
  }
}
