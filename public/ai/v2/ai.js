(() => {
  const STORAGE_KEY = 'ai_v2_selected_conversation_id';

  // DOM要素の取得
  const newConversationBtn = document.getElementById('new-conversation-btn');
  const conversationListEl = document.getElementById('conversation-list');
  const currentTitleEl = document.getElementById('current-conversation-title');
  const chatHistoryEl = document.getElementById('chat-history');
  const errorMessageEl = document.getElementById('error-message');
  const loadingIndicatorEl = document.getElementById('loading-indicator');
  const formEl = document.getElementById('ai-v2-form');
  const questionInputEl = document.getElementById('question-input');
  const submitBtnEl = document.getElementById('submit-btn');

  // 状態管理
  let currentConversationId = null;
  let isSubmitting = false;

  // エラー表示制御
  const showError = (message) => {
    errorMessageEl.textContent = message;
    errorMessageEl.style.display = 'block';
  };

  const clearError = () => {
    errorMessageEl.textContent = '';
    errorMessageEl.style.display = 'none';
  };

  // ローディング・送信ボタン制御
  const setLoading = (loading) => {
    isSubmitting = loading;
    submitBtnEl.disabled = loading;
    questionInputEl.disabled = loading;
    loadingIndicatorEl.style.display = loading ? 'block' : 'none';
  };

  // 選択中会話IDの保存・解除
  const setSelectedConversationId = (id) => {
    currentConversationId = id;
    if (id !== null) {
      sessionStorage.setItem(STORAGE_KEY, String(id));
    } else {
      sessionStorage.removeItem(STORAGE_KEY);
    }
  };

  // 1往復（user + ai）のDOM要素を生成（XSS対策としてtextContentのみ使用）
  const createTurnElement = (turn) => {
    const turnBlock = document.createElement('div');
    turnBlock.className = 'turn-block';

    // ユーザー発言
    const userMsgDiv = document.createElement('div');
    userMsgDiv.className = 'message user';
    const userRoleDiv = document.createElement('div');
    userRoleDiv.className = 'message-role';
    userRoleDiv.textContent = `あなた (#${turn.turn_number})`;
    const userTextDiv = document.createElement('div');
    userTextDiv.textContent = turn.user_message;
    userMsgDiv.appendChild(userRoleDiv);
    userMsgDiv.appendChild(userTextDiv);

    // AI回答
    const aiMsgDiv = document.createElement('div');
    aiMsgDiv.className = 'message ai';
    const aiRoleDiv = document.createElement('div');
    aiRoleDiv.className = 'message-role';
    aiRoleDiv.textContent = 'AI';
    const aiTextDiv = document.createElement('div');
    aiTextDiv.textContent = turn.ai_response;
    aiMsgDiv.appendChild(aiRoleDiv);
    aiMsgDiv.appendChild(aiTextDiv);

    turnBlock.appendChild(userMsgDiv);
    turnBlock.appendChild(aiMsgDiv);
    return turnBlock;
  };

  // チャット履歴全体の描画（直近20往復）
  const renderChatHistory = (turns) => {
    chatHistoryEl.innerHTML = '';
    if (!turns || turns.length === 0) {
      const guide = document.createElement('div');
      guide.className = 'empty-guide';
      guide.textContent = '質問を入力して送信すると、新しい会話が始まります。';
      chatHistoryEl.appendChild(guide);
      return;
    }

    turns.forEach((turn) => {
      chatHistoryEl.appendChild(createTurnElement(turn));
    });
    chatHistoryEl.scrollTop = chatHistoryEl.scrollHeight;
  };

  // 左ペインの会話一覧描画
  const renderConversationList = (conversations) => {
    conversationListEl.innerHTML = '';
    if (!conversations || conversations.length === 0) {
      const emptyLi = document.createElement('li');
      emptyLi.className = 'conversation-empty';
      emptyLi.textContent = '保存された会話はありません';
      conversationListEl.appendChild(emptyLi);
      return;
    }

    conversations.forEach((conv) => {
      const li = document.createElement('li');
      li.className = 'conversation-item';
      if (conv.id === currentConversationId) {
        li.classList.add('active');
      }
      li.textContent = conv.title;
      li.dataset.id = String(conv.id);

      li.addEventListener('click', () => {
        if (isSubmitting) return;
        loadConversationDetail(conv.id);
      });

      conversationListEl.appendChild(li);
    });
  };

  // API: 会話一覧を取得して反映
  const fetchAndRenderConversations = async () => {
    try {
      const res = await fetch('/api/ai/v2/conversations');
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError(data.error || '会話一覧の取得に失敗しました。');
        return [];
      }
      renderConversationList(data.conversations);
      return data.conversations;
    } catch (_err) {
      showError('通信エラーが発生しました。ネットワーク接続を確認してください。');
      return [];
    }
  };

  // API: 指定会話の詳細と履歴（直近20往復）を読み込む
  const loadConversationDetail = async (id) => {
    clearError();
    try {
      const res = await fetch(`/api/ai/v2/conversations/${id}`);
      const data = await res.json();

      if (!res.ok || !data.success) {
        // 削除済みや不正IDの場合は選択解除
        setSelectedConversationId(null);
        currentTitleEl.textContent = '新しい会話';
        renderChatHistory([]);
        showError(data.error || '会話の読み込みに失敗しました。');
        await fetchAndRenderConversations();
        return;
      }

      setSelectedConversationId(data.conversation.id);
      currentTitleEl.textContent = data.conversation.title;
      renderChatHistory(data.turns);
      await fetchAndRenderConversations();
    } catch (_err) {
      showError('通信エラーが発生しました。ネットワーク接続を確認してください。');
    }
  };

  // 新しい会話モードへ切り替え
  const resetToNewConversation = () => {
    if (isSubmitting) return;
    clearError();
    setSelectedConversationId(null);
    currentTitleEl.textContent = '新しい会話';
    renderChatHistory([]);
    fetchAndRenderConversations();
    questionInputEl.focus();
  };

  // 質問送信処理
  const handleFormSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    clearError();
    const question = questionInputEl.value;
    if (question.trim().length === 0) {
      showError('質問内容を入力してください。');
      return;
    }

    setLoading(true);
    try {
      let targetConversationId = currentConversationId;

      // 新規会話の場合は先に会話スレッドを作成
      if (targetConversationId === null) {
        const createRes = await fetch('/api/ai/v2/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const createData = await createRes.json();
        if (!createRes.ok || !createData.success) {
          showError(createData.error || '新しい会話の作成に失敗しました。');
          return;
        }
        targetConversationId = createData.conversation.id;
        setSelectedConversationId(targetConversationId);
      }

      // 質問を送信して1往復を実行・保存
      const turnRes = await fetch(`/api/ai/v2/conversations/${targetConversationId}/turns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      });
      const turnData = await turnRes.json();

      if (!turnRes.ok || !turnData.success) {
        showError(turnData.error || 'AIからの回答取得中にエラーが発生しました。');
        await fetchAndRenderConversations();
        return;
      }

      // 入力欄クリア
      questionInputEl.value = '';

      // 最新の会話詳細（直近20往復）と一覧を再取得して画面同期
      await loadConversationDetail(targetConversationId);
    } catch (_err) {
      showError('通信エラーが発生しました。ネットワーク接続を確認してください。');
    } finally {
      setLoading(false);
      questionInputEl.focus();
    }
  };

  // イベント登録
  newConversationBtn.addEventListener('click', resetToNewConversation);
  formEl.addEventListener('submit', handleFormSubmit);

  // Enter送信（Shift+Enterで改行）
  questionInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      formEl.requestSubmit();
    }
  });

  // 初期ロード処理（再読み込み後の復元を含む）
  const init = async () => {
    const conversations = await fetchAndRenderConversations();
    const savedIdStr = sessionStorage.getItem(STORAGE_KEY);
    if (savedIdStr) {
      const savedId = Number(savedIdStr);
      const exists = conversations.some((c) => c.id === savedId);
      if (exists) {
        await loadConversationDetail(savedId);
        return;
      }
      setSelectedConversationId(null);
    }
  };

  init();
})();