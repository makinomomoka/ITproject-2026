(() => {
  const initDataEl = document.getElementById('chat-init-data');
  if (!initDataEl) return;

  const initData = JSON.parse(initDataEl.textContent || '{}');
  const participantToken = initData.participantToken;

  const messageListEl = document.getElementById('message-list');
  const roomCountEl = document.getElementById('room-count');
  const errorBannerEl = document.getElementById('error-banner');
  const chatRoomAreaEl = document.getElementById('chat-room-area');
  const dynamicFullNoticeEl = document.getElementById('dynamic-full-notice');
  const formEl = document.getElementById('chat-form');
  const userNameInput = document.getElementById('user-name');
  const commentInput = document.getElementById('comment');
  const sendBtn = document.getElementById('send-btn');

  const messageMap = new Map();
  let isJoined = false;
  let heartbeatTimer = null;
  let pollingTimer = null;

  function showError(msg) {
    errorBannerEl.textContent = msg;
    errorBannerEl.hidden = false;
  }

  function clearError() {
    errorBannerEl.textContent = '';
    errorBannerEl.hidden = true;
  }

  function stopTimers() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (pollingTimer) {
      clearInterval(pollingTimer);
      pollingTimer = null;
    }
  }

  function switchToFullView() {
    isJoined = false;
    stopTimers();
    chatRoomAreaEl.hidden = true;
    dynamicFullNoticeEl.hidden = false;
  }

  function formatTimestamp(isoString) {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return isoString;
    return date.toLocaleString('ja-JP', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  // XSS対策: textContent のみ使用
  function createMessageElement(msg) {
    const article = document.createElement('article');
    article.className = 'message-item';
    article.dataset.messageId = String(msg.id);

    const header = document.createElement('div');
    header.className = 'message-header';

    const userSpan = document.createElement('span');
    userSpan.className = 'message-user';
    userSpan.textContent = msg.userName;

    const timeEl = document.createElement('time');
    timeEl.className = 'message-time';
    timeEl.dateTime = msg.createdAt;
    timeEl.textContent = formatTimestamp(msg.createdAt);

    const bodyP = document.createElement('p');
    bodyP.className = 'message-body';
    bodyP.textContent = msg.comment;

    header.appendChild(userSpan);
    header.appendChild(timeEl);
    article.appendChild(header);
    article.appendChild(bodyP);
    return article;
  }

  function mergeAndRenderMessages(incomingList) {
    if (!Array.isArray(incomingList)) return;

    const prevLastId = Array.from(messageMap.keys()).pop();

    for (const msg of incomingList) {
      if (msg && typeof msg.id === 'number') {
        messageMap.set(msg.id, msg);
      }
    }

    const sorted = Array.from(messageMap.values()).sort((a, b) => a.id - b.id);
    const latest20 = sorted.slice(-20);

    messageMap.clear();
    for (const msg of latest20) {
      messageMap.set(msg.id, msg);
    }

    const newLastId = latest20.length > 0 ? latest20[latest20.length - 1].id : undefined;

    messageListEl.replaceChildren();
    if (latest20.length === 0) {
      const emptyP = document.createElement('p');
      emptyP.id = 'empty-notice';
      emptyP.className = 'empty-notice';
      emptyP.textContent = 'メッセージはまだありません。';
      messageListEl.appendChild(emptyP);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const msg of latest20) {
      fragment.appendChild(createMessageElement(msg));
    }
    messageListEl.appendChild(fragment);

    if (prevLastId !== newLastId) {
      messageListEl.scrollTop = messageListEl.scrollHeight;
    }
  }

  mergeAndRenderMessages(initData.initialMessages || []);

  // ルーム入室処理（席確保＋最新20件取得）
  async function joinRoom() {
    try {
      const res = await fetch('/api/chat/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: participantToken }),
      });
      const json = await res.json();

      if (!res.ok) {
        if (json?.code === 'ROOM_FULL') {
          switchToFullView();
          return;
        }
        showError(json?.message || 'チャットルームへの入室に失敗しました。');
        return;
      }

      isJoined = true;
      clearError();
      roomCountEl.textContent = String(json.data.roomCount);
      mergeAndRenderMessages(json.data.messages || []);
      startTimers();
    } catch {
      showError('サーバーとの通信に失敗しました。再読み込みしてください。');
    }
  }

  // 最新20件と参加人数の同期
  async function syncMessages() {
    if (!isJoined) return;
    try {
      const res = await fetch('/api/chat/messages', {
        headers: { 'X-Chat-Token': participantToken },
      });

      if (res.status === 403) {
        // セッション切れの場合は再入室を試みる（満席なら満席画面へ切り替わる）
        await joinRoom();
        return;
      }

      if (!res.ok) {
        showError('メッセージの同期に失敗しました。自動再試行しています...');
        return;
      }

      clearError();
      const json = await res.json();
      if (json?.data?.messages) {
        mergeAndRenderMessages(json.data.messages);
      }
      if (typeof json?.data?.roomCount === 'number') {
        roomCountEl.textContent = String(json.data.roomCount);
      }
    } catch {
      showError('通信が不安定です。再接続を試みています...');
    }
  }

  function startTimers() {
    stopTimers();

    // 15秒ごとの生存確認
    heartbeatTimer = setInterval(async () => {
      if (!isJoined) return;
      try {
        const res = await fetch('/api/chat/heartbeat', {
          method: 'POST',
          headers: { 'X-Chat-Token': participantToken },
        });
        if (res.status === 403) {
          await joinRoom();
        }
      } catch {
        // 次回リトライ
      }
    }, 15_000);

    // 2秒ごとのリアルタイムメッセージ・人数同期
    pollingTimer = setInterval(syncMessages, 2_000);
  }

  // タブ閉じ・ページ離脱時に席を即時解放
  window.addEventListener('pagehide', () => {
    if (!isJoined) return;
    const blob = new Blob([JSON.stringify({ token: participantToken })], {
      type: 'application/json',
    });
    navigator.sendBeacon('/api/chat/leave', blob);
  });

  // フォーム送信処理
  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError();

    if (!isJoined) {
      showError('ルームに入室していないため送信できません。');
      return;
    }

    const userName = userNameInput.value.replace(/[\r\n\t\0]/g, '').trim();
    const comment = commentInput.value.trim();

    if ([...userName].length < 1 || [...userName].length > 20) {
      showError('ユーザー名は1〜20文字で入力してください。');
      userNameInput.focus();
      return;
    }

    if ([...comment].length < 1 || [...comment].length > 500) {
      showError('コメントは1〜500文字で入力してください。');
      commentInput.focus();
      return;
    }

    sendBtn.disabled = true;

    try {
      const res = await fetch('/api/chat/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Chat-Token': participantToken,
        },
        body: JSON.stringify({ userName, comment }),
      });
      const json = await res.json();

      if (!res.ok) {
        if (json?.code === 'NOT_JOINED') {
          await joinRoom();
        }
        showError(json?.message || 'メッセージの送信に失敗しました。');
        return;
      }

      commentInput.value = '';
      commentInput.focus();
      if (json?.data?.message) {
        mergeAndRenderMessages([json.data.message]);
      }
    } catch {
      showError('通信エラーにより送信できませんでした。もう一度お試しください。');
    } finally {
      sendBtn.disabled = false;
    }
  });

  // 初期入室実行
  void joinRoom();
})();