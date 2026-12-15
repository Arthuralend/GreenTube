'use strict'
// Панель окна GreenTube.

const $ = id => document.getElementById(id)
let loading = false

if (!navigator.language.toLowerCase().startsWith('ru')) {
  $('back').title = 'Back (⌘[)'
  $('forward').title = 'Forward (⌘])'
  $('reload').title = 'Reload (⌘R)'
  $('home').title = 'Home (⇧⌘H)'
  $('new-tab').title = 'New Tab (⌘T)'
}

$('back').addEventListener('click', () => window.greentubeToolbar.command('back'))
$('forward').addEventListener('click', () => window.greentubeToolbar.command('forward'))
$('home').addEventListener('click', () => window.greentubeToolbar.command('home'))
$('new-tab').addEventListener('click', () => window.greentubeToolbar.command('new-tab'))
$('reload').addEventListener('click', () => window.greentubeToolbar.command(loading ? 'stop' : 'reload'))
// Двойной клик по пустому месту панели — как по заголовку окна macOS.
document.body.addEventListener('dblclick', (event) => {
  if (event.target === document.body || event.target.id === 'title') window.greentubeToolbar.command('zoom-window')
})

window.greentubeToolbar.onState((state) => {
  $('back').disabled = !state.canGoBack
  $('forward').disabled = !state.canGoForward
  $('title').textContent = state.title || 'GreenTube'
  loading = state.loading
  document.body.classList.toggle('loading', loading)
})
