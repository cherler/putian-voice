const $ = id => document.getElementById(id)
const project = location.pathname.split('/')[3]
const tokenKey = 'xiamimate.project-relay.session.v1'
let token = '', state = null, context = null, pending = false, suggestion = ''
try { token = sessionStorage.getItem(tokenKey) || '' } catch { /* Private frames may disable storage. */ }

function remember(value) {
  token = value
  try { if (value) sessionStorage.setItem(tokenKey, value); else sessionStorage.removeItem(tokenKey) } catch { /* Use memory. */ }
}
function draw() {
  const enabled = state?.available && (state.unlimited || state.remaining > 0)
  $('submit').disabled = pending || !enabled || !context || !$('question').value.trim()
  $('submit').textContent = pending ? '正在回答…' : '提问'
  $('toggle').hidden = !state?.passEnabled
  $('toggle').textContent = state?.unlimited ? '退出免限额' : '使用莆声口令'
  $('quota').textContent = state ? (state.unlimited ? '口令已解锁 · 免限额' : '本站今日剩余 ' + state.remaining + ' / ' + state.dailyLimit + ' 次') : '未连接'
}
async function call(path, body, type) {
  const headers = {}
  if (token && path !== 'unlock') headers.Authorization = 'Bearer ' + token
  if (body !== undefined) headers['Content-Type'] = type
  const response = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers, body,
    signal: AbortSignal.timeout(path === 'ask' ? 70000 : 15000), credentials: 'omit', cache: 'no-store' })
  let data
  try { data = await response.json() } catch { throw Error('中转暂时无法连接，请重试。') }
  if (!response.ok) {
    if (data.code === 'invalid_session') remember('')
    throw Error(data.error || '中转暂时无法连接。')
  }
  return data
}
async function status() {
  try {
    state = await call('status')
    suggestion = state.suggestion
    if (!$('question').value) $('question').value = context?.question || suggestion
    $('retry').hidden = true
    if (!state.available) $('notice').textContent = '服务尚未配置。'
    else if (!state.unlimited && state.remaining === 0) $('notice').textContent = '今日公共额度已用完。可输入莆声口令，或在北京时间零点后再来。'
  } catch (e) {
    state = null
    $('notice').textContent = e.message
    $('retry').hidden = false
  } finally { draw() }
}
window.addEventListener('message', event => {
  if (event.source !== parent || !(event.origin === 'https://cherler.github.io' || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(event.origin))) return
  const data = event.data
  if (data?.type !== 'xiamimate:context' || data.project !== project || typeof data.title !== 'string' ||
      typeof data.material !== 'string' || !data.title.trim() || context) return
  context = { title: data.title.slice(0, 240), question: typeof data.question === 'string' ? data.question.slice(0, 1200) : '' }
  $('topic').textContent = context.title
  $('material').value = data.material.slice(0, 6000)
  $('sources').open = project === 'crossborder'
  if (data.material.length > 6000) $('notice').textContent = '本次带入前 6000 字，可在资料框内编辑。'
  if (context.question) $('question').value = context.question
  draw()
})
$('question').addEventListener('input', draw)
$('retry').onclick = () => { $('notice').textContent = ''; void status() }
$('toggle').onclick = async () => {
  if (state?.unlimited) { remember(''); $('notice').textContent = ''; await status(); return }
  $('unlock').hidden = !$('unlock').hidden
  $('toggle').setAttribute('aria-expanded', String(!$('unlock').hidden))
  if (!$('unlock').hidden) $('phrase').focus()
}
$('unlock').onsubmit = async event => {
  event.preventDefault()
  try {
    const result = await call('unlock', $('phrase').value, 'text/plain')
    remember(result.token); $('phrase').value = ''; $('unlock').hidden = true
    $('toggle').setAttribute('aria-expanded', 'false')
    $('notice').textContent = ''
    await status()
  } catch (e) { $('notice').textContent = e.message }
}
$('ask').onsubmit = async event => {
  event.preventDefault()
  if ($('submit').disabled) return
  pending = true; draw()
  $('notice').textContent = '正在等待百炼回答…'
  $('result').hidden = true
  try {
    const result = await call('ask', JSON.stringify({ title: context.title, question: $('question').value.trim(), material: $('material').value }), 'application/json')
    state = result
    $('answer').textContent = result.answer; $('result').hidden = false
    $('notice').textContent = ''; $('result').scrollIntoView({ block: 'nearest' })
  } catch (e) {
    $('notice').textContent = e.message || '连接中断，请重试。'
    await status()
  } finally { pending = false; draw() }
}
if (parent === window) {
  context = { title: '项目助手', question: '' }
  $('topic').textContent = '项目助手'; $('sources').open = true
}
void status()
