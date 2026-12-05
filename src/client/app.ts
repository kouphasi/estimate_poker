// 全ページ共通の小さな拡張（JS無効でもフォームは動作する）

// data-confirm: 送信前に確認ダイアログ
document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement
  const message = form.dataset.confirm
  if (message && !confirm(message)) e.preventDefault()
})

function showToast(message: string, type: 'success' | 'error' | 'info' = 'success') {
  const region = document.getElementById('toast-region')
  if (!region) return
  const el = document.createElement('div')
  el.className = `toast toast-${type}`
  el.setAttribute('role', 'status')
  el.textContent = message
  region.appendChild(el)
  setTimeout(() => el.remove(), 3200)
}

// data-copy: クリップボードへコピー
document.addEventListener('click', async (e) => {
  const button = (e.target as HTMLElement).closest<HTMLElement>('[data-copy]')
  if (!button) return
  try {
    await navigator.clipboard.writeText(button.dataset.copy ?? '')
    showToast('コピーしました')
  } catch {
    showToast('コピーできませんでした', 'error')
  }
})

// サーバーから渡されたフラッシュメッセージを数秒後に消す
document.querySelectorAll('#toast-region .toast').forEach((el) => setTimeout(() => el.remove(), 4000))
