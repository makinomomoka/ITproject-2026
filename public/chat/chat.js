(() => {
  const initDataEl = document.getElementById('chat-init-data');
  if (!initDataEl) return;

  const initData = JSON.parse(initDataEl.textContent || '{}');
  const participantToken = initData.participantToken;
  const usePollingFallback = Boolean(initData.usePollingFallback);

  const messageListEl = document.getElementById('message-list');
  const roomCountEl = document.getElementById('room-count');
  const errorBannerEl = document.getElementById('error-banner');
  const chatRoomAreaEl = document.getElementById('chat-room-area');
  const dynamicFullNoticeEl = document.getElementById('dynamic-full-notice');
  const formEl = document.getElementById('chat-form');
  const userNameInput = document.getElementById('user-name');
  const commentInput = document.getElementById('comment');
  const sendBtn = document.getElementById('send-btn');

  // メッセージ状態管理（ID重複排除用）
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

  // DOM要素を安全に生成（XSS防止のため textContent のみ使用）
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

  // 履歴・新着をIDで重複排除して統合し、最新20件を古い順で描画
  function mergeAndRenderMessages(incomingList) {
    if (!Array.isArray(incomingList)) return;

    for (const msg of incomingList) {
      if (msg && typeof msg.id === 'number') {
        messageMap.set(msg.id, msg);
      }
    }

    // ID昇順にソートし、最新20件のみ残す
    const sorted = Array.from(messageMap.values()).sort((a, b) => a.id - b.id);
    const latest20 = sorted.slice(-20);

    messageMap.clear();
    for (const msg of latest20) {
      messageMap.set(msg.id, msg);
    }

    // 再描画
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
    messageListEl.scrollTop = messageListEl.scrollHeight;
  }

  // 初期表示データを整形描画
  mergeAndRenderMessages(initData.initialMessages || []);

  // Socket.IO インスタンスは1度だけ生成し、リスナーもトップレベルで1回だけ登録
  const socket = io();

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

  function startTimers() {
    stopTimers();

    // 15秒ごとの生存確認（異常切断時の席回収対策）
    heartbeatTimer = setInterval(() => {
      if (!isJoined) return;
      socket.emit('chat:heartbeat', (res) => {
        if (!res || !res.ok) {
          showError('セッション期限が切れました。ページを再読み込みしてください。');
        }
      });
    }, 15_000);

    // REDIS_URL 未設定のマルチインスタンス環境向け差分同期（3秒間隔）
    if (usePollingFallback) {
      pollingTimer = setInterval(async () => {
        if (!isJoined) return;
        try {
          const res = await fetch('/api/chat/messages', {
            headers: { 'X-Chat-Token': participantToken },
          });
          if (res.status === 403) {
            switchToFullView();
            socket.disconnect();
            return;
          }
          if (!res.ok) return;
          const json = await res.json();
          if (json?.data?.messages) {
            mergeAndRenderMessages(json.data.messages);
          }
          if (typeof json?.data?.roomCount === 'number') {
            roomCountEl.textContent = String(json.data.roomCount);
          }
        } catch {
          // ポーリング一時失敗は次回リトライに委ねる
        }
      }, 3_000);
    }
  }

  // 接続・再接続時にルーム入室と最新20件同期を実行
  socket.on('connect', () => {
    socket.emit('chat:join', { token: participantToken }, (res) => {
      if (!res || !res.ok) {
        if (res?.code === 'ROOM_FULL') {
          switchToFullView();
          socket.disconnect();
          return;
        }
        showError(res?.message || 'チャットルームへの入室に失敗しました。');
        return;
      }

      isJoined = true;
      clearError();
      roomCountEl.textContent = String(res.roomCount);
      mergeAndRenderMessages(res.messages || []);
      startTimers();
    });
  });

  socket.on('chat:message', (payload) => {
    if (!isJoined || !payload?.message) return;
    mergeAndRenderMessages([payload.message]);
  });

  socket.on('chat:presence', (payload) => {
    if (typeof payload?.roomCount === 'number') {
      roomCountEl.textContent = String(payload.roomCount);
    }
  });

  socket.on('disconnect', () => {
    isJoined = false;
    showError('サーバーとの通信が切断されました。自動再接続を試みています...');
  });

  socket.on('connect_error', () => {
    showError('リアルタイム通信の接続に失敗しました。ネットワーク状況を確認してください。');
  });

  // フォーム送信処理
  formEl.addEventListener('submit', (e) => {
    e.preventDefault();
    clearError();

    if (!isJoined) {
      showError('ルームに接続されていないため送信できません。');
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

    socket.emit('chat:send', { userName, comment }, (res) => {
      sendBtn.disabled = false;

      if (!res || !res.ok) {
        // 失敗時はコメントを残したままエラー通知
        showError(res?.message || 'メッセージの送信に失敗しました。');
        return;
      }

      // 成功時はユーザー名を保持し、コメント欄のみクリア
      commentInput.value = '';
      commentInput.focus();
      if (res.message) {
        mergeAndRenderMessages([res.message]);
      }
    });
  });
})();