// The developer's start options: a small window at the right of the main menu, apart from what players see.
// Dev server only: hud.js never makes it in a build. Styled in hud.css (.dev-menu).
// Each choice is kept through reloads of this tab.
const START_KEY = 'madcup-debug-start'
const HEALTH_KEY = 'madcup-debug-health'
// What the player's truck can start with, in percent. The first is the normal race.
const HEALTHS = [100, 25]

const load = (key) => {
  try { return sessionStorage.getItem(key) } catch { return null }
}
const save = (key, value) => {
  try { sessionStorage.setItem(key, value) } catch {}
}

// startNames: the debug start points, offered after the start line itself.
export function createDevMenu(parent, startNames) {
  const add = (tag, className, to, text) => {
    const node = document.createElement(tag)
    node.className = className
    if (text != null) node.textContent = text
    to.append(node)
    return node
  }
  const root = add('div', 'dev-menu', parent)
  add('div', 'dev-menu-head', root, 'DEV')

  // A labeled row of buttons, one of them chosen. Returns a function that gives the chosen one's index.
  function choice(label, names, key) {
    add('div', 'dev-menu-label', root, label)
    const row = add('div', 'dev-menu-row', root)
    row.setAttribute('role', 'group')
    row.setAttribute('aria-label', label)
    let chosen = Math.max(0, names.indexOf(load(key)))
    const buttons = names.map((name, i) => {
      const button = add('button', 'dev-menu-opt', row, name)
      button.type = 'button'
      button.addEventListener('click', () => {
        chosen = i
        save(key, name)
        show()
      })
      return button
    })
    const show = () => buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === chosen)))
    show()
    return () => chosen
  }

  const start = choice('Start from', ['Start line', ...startNames], START_KEY)
  const health = choice('Start health', HEALTHS.map((n) => `${n}%`), HEALTH_KEY)
  return {
    // Index into startNames, or -1 for the start line.
    startIndex: () => start() - 1,
    // From 0 to 1, as in game/damage.js.
    startHealth: () => HEALTHS[health()] / 100,
  }
}
