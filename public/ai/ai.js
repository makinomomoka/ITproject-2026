document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('ai-form');
  const questionInput = document.getElementById('question-input');
  const submitBtn = document.getElementById('submit-btn');
  const loadingIndicator = document.getElementById('loading-indicator');
  const errorMessage = document.getElementById('error-message');
  const answerContainer = document.getElementById('answer-container');
  const answerText = document.getElementById('answer-text');

  const showError = (msg) => {
    errorMessage.textContent = msg;
    errorMessage.classList.remove('hidden');
  };

  const hideError = () => {
    errorMessage.textContent = '';
    errorMessage.classList.add('hidden');
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError();

    const question = questionInput.value;
    if (!question || question.trim().length === 0) {
      showError('質問内容を入力してください。');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = '送信中...';
    loadingIndicator.classList.remove('hidden');

    try {
      const response = await fetch('/ai/ask', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ question }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        answerText.textContent = data.answer;
        answerContainer.classList.remove('hidden');
      } else {
        showError(data.error || '回答の取得に失敗しました。');
      }
    } catch (err) {
      console.error('Fetch error:', err);
      showError('通信エラーが発生しました。ネットワーク接続を確認してください。');
    } finally {
      loadingIndicator.classList.add('hidden');
      submitBtn.disabled = false;
      submitBtn.textContent = '質問する';
    }
  });
});