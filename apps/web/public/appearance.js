// Runs before the stylesheet and React so a saved dark page never starts in light mode.
;(() => {
  const key = 'travel:appearance'
  const root = document.documentElement
  const meta = document.querySelector('meta[name="theme-color"]')
  const system = matchMedia('(prefers-color-scheme: dark)')
  const normalize = (value) => (value === 'dark' || value === 'light' ? value : 'system')
  let mode = 'system'
  function read() {
    try {
      mode = normalize(localStorage.getItem(key))
    } catch {
      // A private window may only allow a preference for the current document.
    }
    apply()
  }
  function apply() {
    const dark = mode === 'dark' || (mode === 'system' && system.matches)
    root.classList.toggle('dark', dark)
    root.classList.toggle('light', !dark)
    root.dataset.appearance = mode
    root.dataset.theme = dark ? 'dark' : 'light'
    root.style.colorScheme = root.dataset.theme
    meta.content = dark ? '#101b19' : '#f9f8f4'
    document.dispatchEvent(new Event('travel:appearance-changed'))
  }
  document.addEventListener('travel:set-appearance', (event) => {
    mode = normalize(event.detail)
    apply()
    try {
      if (mode === 'system') localStorage.removeItem(key)
      else localStorage.setItem(key, mode)
    } catch {
      // Keep the active preference even when persistence is unavailable.
    }
  })
  system.addEventListener('change', () => {
    if (mode === 'system') apply()
  })
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) read()
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) read()
  })
  read()
})()
