let deferredInstallPrompt = null

function isInstalledPwa() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true
}

function updateOfflineMessage() {
  const banner = document.getElementById('offlineBanner')
  if (banner) banner.hidden = navigator.onLine
}

window.addEventListener('online', updateOfflineMessage)
window.addEventListener('offline', updateOfflineMessage)
updateOfflineMessage()

if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .catch(error => console.error('Não foi possível ativar o modo PWA:', error))
  })
}

const installButton = document.getElementById('installAppButton')
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)

if (installButton && !isInstalledPwa()) {
  if (isIos) {
    installButton.hidden = false
    installButton.textContent = 'Instalar no iPhone'
    installButton.addEventListener('click', () => {
      alert('No Safari, toque em Compartilhar e escolha “Adicionar à Tela de Início”.')
    })
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault()
    deferredInstallPrompt = event
    installButton.hidden = false
    installButton.textContent = 'Instalar app'
  })

  installButton.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return
    deferredInstallPrompt.prompt()
    const choice = await deferredInstallPrompt.userChoice
    deferredInstallPrompt = null
    if (choice.outcome === 'accepted') installButton.hidden = true
  })
}

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null
  if (installButton) installButton.hidden = true
})
