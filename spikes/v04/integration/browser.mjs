import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

export async function browser({ url, home, evidence, env, log, control }) {
  const dir = join(home, 'cdp-test')
  for (const sub of ['Local','Roaming']) mkdirSync(join(home, 'AppData', sub), { recursive: true })
  env = { ...env, LOCALAPPDATA: join(home, 'AppData/Local'), APPDATA: join(home, 'AppData/Roaming') }
  const exe = join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe')
  const args = ['--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-port=0', '--user-data-dir=' + dir, '--window-size=1440,960', 'about:blank']
  const child = spawn(exe, args, { cwd: home, env, stdio: 'ignore', windowsHide: true })
  const closed = once(child, 'close')
  log({ chrome: child.pid, exe, args })
  let ws, seq = 0
  const pending = new Map()
  function send(method, params = {}) {
    const id = ++seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(method + ' timeout')), 8000)
      pending.set(id, msg => {
        clearTimeout(timer)
        pending.delete(id)
        if (msg.error) reject(Error(method + ' failed'))
        else resolve(msg.result)
      })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, userGesture: true })
    if (r.exceptionDetails) throw Error('DOM evaluation failed')
    return r.result.value
  }
  async function capture(label) {
    if (control) label = 'control-' + label
    const dom = await evaluate(`({text:document.body.innerText.slice(0,1500),
      buttons:[...document.querySelectorAll('button')].filter(b=>b.offsetWidth).map(b=>b.innerText),
      path:location.pathname, ready:document.readyState})`)
    log({ label, dom })
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(evidence, label + '.png'), Buffer.from(data, 'base64'))
  }
  try {
    let port
    for (let i = 0; !port && i < 200; i++) {
      await wait(100)
      try { port = parseInt(readFileSync(join(dir, 'DevToolsActivePort'), 'utf8')) } catch {}
    }
    if (!port) throw Error('no CDP port')
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
    ws = new WebSocket(pages.find(x => x.type === 'page').webSocketDebuggerUrl)
    await once(ws, 'open')
    ws.onmessage = ({ data }) => {
      const msg = JSON.parse(data)
      if (msg.id) return pending.get(msg.id)?.(msg)
      if (msg.method === 'Runtime.consoleAPICalled') {
        const value = msg.params.args[0]?.value
        if (/^M13 /.test(value)) log({ console: value })
      }
      if (msg.method === 'Runtime.exceptionThrown') log({ exception: msg.params.exceptionDetails.text })
      if (msg.method === 'Network.responseReceived') {
        const { url, status } = msg.params.response
        if (msg.params.type === 'Document' || url.includes('dsh-m13-probe'))
          log({ path: new URL(url).pathname, status })
      }
    }
    for (const domain of ['Runtime','Page','Network']) await send(domain + '.enable')
    log(await send('Browser.getVersion'))
    await send('Page.navigate', { url })
    await wait(4000)
    await capture('initial')
    const clicked = await evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find(b => b.offsetWidth &&
        /^(我知道了|知道了|继续|Got it|Continue)$/.test(b.innerText.trim()))
      if (!button) return false
      button.click()
      return button.innerText
    })()`)
    log({ clicked })
    await wait(2500)
    await capture('after')
    if (control) return
    for (const [label, text] of [['member','M13 member'], ['pane','M13 Groups'], ['nonmember','M13 nonmember'], ['unknown','M13 unknown'], ['return','M13 member']]) {
      const hit = await evaluate(`(() => {
        const el = [...document.querySelectorAll('*')].findLast(e => e instanceof HTMLElement &&
          e.offsetWidth && e.innerText.trim() === ${JSON.stringify(text)})
        if (!el) return false
        el.click()
        return el.tagName
      })()`)
      log({ text, hit })
      if (!hit) continue
      await wait(1100)
      await capture(label)
    }
  } finally {
    if (ws?.readyState === 1) {
      await send('Browser.close').catch(() => {})
      ws.close()
    }
    if (!await Promise.race([closed, wait(3000, false, { ref: false })])) child.kill()
    log({ chromeClosed: child.pid, result: await closed })
  }
}
