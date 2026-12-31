// Minimal Chrome DevTools Protocol driver for the isolated DSH UI check.
// Usage: node tools/cdp-browser.mjs <debugPort> body|click:<text>|eval:<js>|screenshot:<path>
import fs from 'node:fs/promises'

const port = process.argv[2]
const command = process.argv[3] ?? 'body'
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const page = list.find((item) => item.type === 'page' && /^http/.test(item.url ?? ''))
if (!page) throw new Error('no HTTP page target found')

const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true })
  socket.addEventListener('error', reject, { once: true })
})

let nextId = 1
const pending = new Map()
socket.addEventListener('message', (event) => {
  const message = JSON.parse(String(event.data))
  if (message.id === undefined) return
  const request = pending.get(message.id)
  if (!request) return
  pending.delete(message.id)
  if (message.error) request.reject(new Error(JSON.stringify(message.error)))
  else request.resolve(message.result)
})

function send(method, params = {}) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text)
  return result.result?.value
}

await send('Runtime.enable')
await send('Page.enable')
await new Promise((resolve) => setTimeout(resolve, 1200))

if (command === 'body') {
  console.log(await evaluate('document.body.innerText'))
} else if (command.startsWith('click:')) {
  const text = command.slice('click:'.length)
  const value = await evaluate(`(() => {
    const wanted = ${JSON.stringify(text)};
    const visible = (element) => element instanceof HTMLElement && element.offsetParent !== null;
    const candidates = [...document.querySelectorAll('*')].filter((element) => visible(element) && element.textContent.trim() === wanted);
    const leaf = candidates.at(-1);
    if (!leaf) return { clicked: false, reason: 'not found', wanted };
    let target = leaf;
    while (target && target !== document.body && !target.matches('button,a,[role="button"],[role="option"],[role="menuitem"],[tabindex]') && getComputedStyle(target).cursor !== 'pointer') {
      target = target.parentElement;
    }
    target = target || leaf;
    target.click();
    return { clicked: true, tag: target.tagName, text: target.textContent.trim().slice(0, 120) };
  })()`)
  console.log(JSON.stringify(value))
  await new Promise((resolve) => setTimeout(resolve, 800))
} else if (command.startsWith('eval:')) {
  console.log(JSON.stringify(await evaluate(command.slice('eval:'.length))))
} else if (command.startsWith('screenshot:')) {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  await fs.writeFile(command.slice('screenshot:'.length), Buffer.from(result.data, 'base64'))
  console.log('screenshot written')
} else {
  throw new Error(`unknown command: ${command}`)
}
socket.close()
