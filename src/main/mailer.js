// Sends report emails through Gmail using an App Password (Google Account → Security → App passwords).
const nodemailer = require('nodemailer');
const config = require('./config');

function transport() {
  const e = config.get().email;
  const pass = config.decrypt(e.appPasswordEnc).replace(/\s+/g, '');
  if (!e.gmailUser || !pass) throw new Error('Add your Gmail address and App Password in Settings → Email reports first.');
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: e.gmailUser, pass },
  });
}

async function send({ subject, html, text }) {
  const e = config.get().email;
  const t = transport();
  await t.sendMail({
    from: `Morning <${e.gmailUser}>`,
    to: e.to || e.gmailUser,
    subject,
    html,
    text,
  });
}

async function verify() {
  await transport().verify();
}

module.exports = { send, verify };
