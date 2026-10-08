import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import QRCode from 'qrcode';
import { ILink, LOGIN_BASE, trustedBase } from './ilink.mjs';
import { privateDir, readJson, writeJson, sleep, isAlive, errorCode } from './util.mjs';
import { validateCredentials } from './gateway.mjs';

function openBrowser(url) {
  if (process.platform === 'darwin') { const child = spawn('/usr/bin/open', [url], { stdio: 'ignore' }); child.on('error', () => {}); }
}

export async function login(dir, open = false) {
  privateDir(dir);
  const urlFile = path.join(dir, 'login-url.json');
  const existing = readJson(urlFile);
  if (existing && isAlive(existing.pid)) {
    console.log(`登录页面已在运行：${existing.url}`);
    if (open) openBrowser(existing.url);
    return;
  }
  const api = new ILink();
  const secret = randomBytes(24).toString('hex');
  const route = `/${secret}/`;
  const nonce = randomBytes(18).toString('base64');
  let view = { phase: 'starting', message: '正在向腾讯 iLink 申请二维码…', version: 0 };
  let png = null, verifyCode = '', retry = false, origin;
  let requestInFlight = false;
  const server = http.createServer(async (req, res) => {
    const target = req.url;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; form-action 'self'`);
    if (req.headers.host !== new URL(origin).host || !target?.startsWith(route)) { res.writeHead(404).end(); return; }
    const endpoint = target.slice(route.length).split('?')[0];
    try {
      if (req.method === 'GET' && !endpoint) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pi · 微信绑定</title>
<style>body{max-width:620px;margin:48px auto;padding:20px;font:17px system-ui;line-height:1.7;background:#f7f8fa;color:#17212b}main{background:white;border-radius:18px;padding:28px}img{width:320px;max-width:100%}input,button{padding:12px;font:inherit}small{color:#596579}#verify{display:none}</style>
<main><h1>Pi · 微信 ClawBot</h1><p>用你自己的微信「扫一扫」扫描并确认。只有扫码绑定者能下达任务。</p><img id="qr" alt="二维码加载中"><p id="status">准备中…</p>
<form id="verify"><p>请输入手机微信显示的配对数字（仅提交给腾讯）：</p><input id="code" inputmode="numeric" pattern="[0-9]{1,12}" autocomplete="off" required><button>确认配对</button></form>
<button id="retry" hidden>刷新二维码</button><p><small>此页面仅监听本机。绑定后，微信消息会发给本机配置的 Pi 模型，任务以当前 macOS 账号权限执行（不是沙箱）。不要把二维码或此页面地址分享给别人。<br>登录完成后，向「微信ClawBot」发送 /help。</small></p></main>
<script nonce="${nonce}">
const base = ${JSON.stringify(route)}; let version = -1;
async function post(action,body){return fetch(base+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});}
document.querySelector('#verify').onsubmit=async e=>{e.preventDefault();await post('verify',{code:document.querySelector('#code').value});document.querySelector('#code').value='';};
document.querySelector('#retry').onclick=()=>post('retry',{});
async function update(){try{const s=await(await fetch(base+'status')).json();document.querySelector('#status').textContent=s.message;document.querySelector('#verify').style.display=s.phase==='need_verifycode'?'block':'none';document.querySelector('#retry').hidden=!['error','expired'].includes(s.phase);if(s.version && s.version!==version){version=s.version;document.querySelector('#qr').src=base+'qr.png?v='+version;}if(s.phase==='confirmed'){document.querySelector('#qr').hidden=true;return;}}catch{}setTimeout(update,1000);}update();
</script></html>`);
      } else if (req.method === 'GET' && endpoint === 'status') {
        res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(view));
      } else if (req.method === 'GET' && endpoint === 'qr.png' && png) {
        res.setHeader('Content-Type', 'image/png'); res.end(png);
      } else if (req.method === 'POST' && ['verify', 'retry'].includes(endpoint)) {
        if (req.headers.origin !== origin) { res.writeHead(403).end(); return; }
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 1024) { res.writeHead(413).end(); return; }
        }
        const data = JSON.parse(body || '{}');
        if (endpoint === 'verify') {
          if (view.phase !== 'need_verifycode' || requestInFlight || !/^\d{1,12}$/.test(data.code || '')) { res.writeHead(400).end(); return; }
          verifyCode = data.code;
          view = { ...view, phase: 'scaned', message: '正在验证配对数字…' };
        } else retry = true;
        res.writeHead(204).end();
      } else res.writeHead(404).end();
    } catch { if (!res.headersSent) res.writeHead(400); res.end(); }
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  const url = origin + route;
  writeJson(urlFile, { url, pid: process.pid, startedAt: Date.now() });
  console.log(`微信绑定页面（仅本机）：${url}`);
  if (open) openBrowser(url);
  let qr = null, baseUrl = LOGIN_BASE, qrAt = 0, refreshes = 0;
  const deadline = Date.now() + 10 * 60_000;
  try {
    while (Date.now() < deadline) {
      if (!qr || retry) {
        retry = false; verifyCode = ''; baseUrl = LOGIN_BASE;
        try {
          qr = await api.qr();
          if (typeof qr.qrcode !== 'string' || typeof qr.qrcode_img_content !== 'string' || qr.qrcode_img_content.length > 16000) throw new Error('Invalid QR response');
          png = await QRCode.toBuffer(qr.qrcode_img_content, { width: 480, margin: 3 });
          fs.writeFileSync(path.join(dir, 'login-qr.png'), png, { mode: 0o600 });
          qrAt = Date.now();
          view = { phase: 'wait', message: '请用自己的微信扫一扫，然后在手机上确认。', version: view.version + 1 };
          console.log('二维码已生成。请扫码；如需配对码，请在本机浏览器页面输入。');
        } catch (error) {
          qr = null; view = { ...view, phase: 'error', message: `申请二维码失败（${errorCode(error)}），请检查网络后刷新。` };
          // Wait for an explicit retry instead of hammering the login endpoint.
          while (!retry && Date.now() < deadline) await sleep(500);
          continue;
        }
      }
      if (view.phase === 'need_verifycode' && !verifyCode) {
        if (Date.now() - qrAt > 4 * 60_000) retry = true;
        await sleep(300); continue;
      }
      let status;
      try {
        requestInFlight = true;
        status = await api.qrStatus(qr.qrcode, baseUrl, verifyCode);
      } catch (error) {
        if (error.name !== 'TimeoutError') view = { ...view, message: '连接微信服务器暂时失败，正在重试…' };
        await sleep(1500); continue;
      } finally { requestInFlight = false; }
      if (status.status === 'confirmed') {
        const credentials = validateCredentials({
          token: status.bot_token, botId: status.ilink_bot_id, userId: status.ilink_user_id,
          baseUrl: status.baseurl || LOGIN_BASE, savedAt: new Date().toISOString(),
        });
        writeJson(path.join(dir, 'credentials.json'), credentials);
        view = { ...view, phase: 'confirmed', message: '微信绑定成功！后台 Gateway 会自动接入。请在微信ClawBot发送 /help 或一条任务。此页面可以关闭。' };
        console.log('微信绑定成功，凭据已安全保存；未打印令牌。');
        await sleep(60000); return;
      }
      if (status.status === 'scaned_but_redirect') {
        baseUrl = trustedBase(`https://${status.redirect_host}`);
      } else if (status.status === 'need_verifycode') {
        view = { ...view, phase: 'need_verifycode', message: verifyCode ? '配对数字不匹配，请重新输入手机上的数字。' : '请在下方输入手机微信显示的配对数字。' };
        verifyCode = '';
      } else if (['expired', 'verify_code_blocked'].includes(status.status)) {
        if (++refreshes <= 3) retry = true;
        else {
          view = { ...view, phase: 'expired', message: '二维码已失效或配对尝试过多，请点击刷新重试。' };
          while (!retry && Date.now() < deadline) await sleep(500);
        }
      } else if (status.status === 'binded_redirect') {
        view = { ...view, phase: 'error', message: '此微信已绑定其他实例，但本机未收到新的凭据。请在微信ClawBot里检查或解除旧绑定，然后刷新重试。' };
        while (!retry && Date.now() < deadline) await sleep(500);
      } else if (status.status === 'scaned') {
        verifyCode = ''; view = { ...view, phase: 'scaned', message: '已扫码，请在手机微信上确认连接。' };
      }
      await sleep(1000);
    }
    console.log('扫码流程超时，请重新运行 npm run login。');
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    if (readJson(urlFile)?.pid === process.pid) fs.rmSync(urlFile, { force: true });
    fs.rmSync(path.join(dir, 'login-qr.png'), { force: true });
    verifyCode = '';
  }
}
