const encoder = new TextEncoder();
const mailbox = /^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z0-9-]+$/i;

export class SmtpError extends Error {
  constructor(stage, code) {
    super(code === undefined ? stage : `${stage} (SMTP ${code})`);
    this.retryable = code >= 400 && code < 500 || code === undefined && ['timeout', 'connection',
      'greeting', 'authentication', 'sender', 'recipient', 'message data', 'message acceptance'].includes(stage);
  }
}

function base64(value) {
  const bytes = encoder.encode(value);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function wrapBase64(value) {
  return base64(value).match(/.{1,76}/g)?.join('\r\n') ?? '';
}

// Socket reads can split a line or include parts of the next reply.
// Keep the remainder between commands and follow lines marked with a hyphen.
function readReplies(reader) {
  const decoder = new TextDecoder();
  let buffer = '';

  return async function readReply(stage) {
    const lines = [];
    let code;
    while (lines.length < 50) {
      let end = buffer.indexOf('\r\n');
      while (end < 0) {
        const { value, done } = await reader.read();
        if (done) throw new SmtpError(stage);
        buffer += decoder.decode(value, { stream: true });
        if (buffer.length > 16384) throw new SmtpError(stage);
        end = buffer.indexOf('\r\n');
      }

      const line = /^(\d{3})(?:([ -])(.*))?$/.exec(buffer.slice(0, end));
      buffer = buffer.slice(end + 2);
      if (!line || (code && code !== Number(line[1]))) throw new SmtpError(stage);
      code = Number(line[1]);
      lines.push(line[3] ?? '');
      if (line[2] !== '-') return { code, lines };
    }
    throw new SmtpError(stage);
  };
}

async function submit(socket, { from, to, password, subject, text, html, messageId, date }) {
  await socket.opened;
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  const readReply = readReplies(reader);

  async function command(stage, message, ...expected) {
    let reply;
    try {
      if (message !== null) await writer.write(encoder.encode(`${message}\r\n`));
      reply = await readReply(stage);
    } catch {
      throw new SmtpError(stage);
    }
    if (!expected.includes(reply.code)) throw new SmtpError(stage, reply.code);
    return reply;
  }

  try {
    const domain = from.split('@')[1];
    await command('greeting', null, 220);
    const { lines } = await command('greeting', `EHLO ${domain}`, 250);
    const mechanisms = lines.flatMap(line => /^AUTH[ =](.*)$/i.exec(line)?.[1].toUpperCase().split(/\s+/) ?? []);
    if (mechanisms.includes('PLAIN')) {
      const payload = base64(`\0${from}\0${password}`);
      const reply = await command('authentication', `AUTH PLAIN ${payload}`, 235, 334);
      if (reply.code === 334) await command('authentication', payload, 235);
    } else if (mechanisms.includes('LOGIN')) {
      await command('authentication', 'AUTH LOGIN', 334);
      await command('authentication', base64(from), 334);
      await command('authentication', base64(password), 235);
    } else {
      throw new SmtpError('authentication mechanism unavailable');
    }

    await command('sender', `MAIL FROM:<${from}>`, 250);
    await command('recipient', `RCPT TO:<${to}>`, 250, 251);
    await command('message data', 'DATA', 354);
    const headers = [
      `From: Savepoint <${from}>`,
      `To: <${to}>`,
      `Subject: =?UTF-8?B?${base64(subject)}?=`,
      `Date: ${date.toUTCString()}`,
      `Message-ID: <${messageId}@${domain}>`,
      'MIME-Version: 1.0',
    ];
    let messageLines;
    if (typeof html === 'string' && html.length > 0) {
      const safeId = String(messageId).replace(/[^a-z0-9]/gi, '') || 'alt';
      const boundary = `sp-${safeId}`;
      messageLines = [
        ...headers,
        `Content-Type: multipart/alternative; boundary="${boundary}"`,
        '',
        `--${boundary}`,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64(text),
        '',
        `--${boundary}`,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64(html),
        `--${boundary}--`,
        '.',
      ];
    } else {
      messageLines = [
        ...headers,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64(text),
        '.',
      ];
    }
    const message = messageLines.join('\r\n');
    await command('message acceptance', message, 250);
  } finally {
    writer.releaseLock();
    reader.releaseLock();
  }
}

export async function sendSmtp(connect, { host, from, to, password, subject, text, html,
  messageId = crypto.randomUUID(), date = new Date() }) {
  if (!mailbox.test(from) || !mailbox.test(to)) throw new SmtpError('invalid address');
  const socket = connect({ hostname: host, port: 465 }, { secureTransport: 'on' });
  socket.closed.catch(() => {});
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new SmtpError('timeout')), 8000);
  });
  try {
    await Promise.race([submit(socket, { from, to, password, subject, text, html, messageId, date }), deadline]);
  } catch (error) {
    throw error instanceof SmtpError ? error : new SmtpError('connection');
  } finally {
    clearTimeout(timer);
    void socket.close().catch(() => {});
  }
}
