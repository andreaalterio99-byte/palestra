// Server locale per provare l'app nel browser senza Google: esegue i veri apps-script/*.gs
// sul finto SpreadsheetApp di tests/helpers/gas-mock.js. Solo per sviluppo.
// Uso: node tools/fake-gas-server.mjs [porta]   → stampa la configurazione URL|token.
import http from 'node:http';
import { createGas } from '../tests/helpers/gas-mock.js';

const port = Number(process.argv[2] || 8766);
const g = createGas();
g.call('setup');
const token = g.props.TOKEN;
// Routine di esempio nel tab Routine
const R = g.ss.getSheetByName('Routine');
const rows = [
  ['Push A', 1, 'Panca piana (bilanciere)', 3, 1, 6, 8, 80, 150, '', 'Scheda 1', 'Scapole addotte'],
  ['Push A', 2, 'Croci ai cavi', 3, 0, 10, 12, 15, 60, 'A', 'Scheda 1', ''],
  ['Push A', 3, 'Alzate laterali (manubri)', 3, 0, 12, 15, 8, 60, 'A', 'Scheda 1', ''],
  ['Push A', 4, 'Esercizio inventato', 2, 0, 10, 10, '', 90, '', 'Scheda 1', ''],
  ['Pull A', 1, 'Trazioni alla sbarra', 4, 0, 6, 10, '', 120, '', 'Scheda 1', ''],
];
R.getRange(2, 1, rows.length, rows[0].length).setValues(rows);

http.createServer((req, res) => {
  const send = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' });
    res.end(body);
  };
  const url = new URL(req.url, `http://localhost:${port}`);
  if (req.method === 'GET' && url.searchParams.get('action') === 'devconfig') {
    return send(200, JSON.stringify({ url: `http://127.0.0.1:${port}/exec`, token }));
  }
  if (req.method === 'GET') {
    const out = g.call('doGet', { parameter: Object.fromEntries(url.searchParams) });
    return send(200, out.text ?? out.getContent?.());
  }
  if (req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const delay = Number(url.searchParams.get('delay') || 300);
      setTimeout(() => {
        const out = g.call('doPost', { postData: { contents: body } });
        const S = g.ss.getSheetByName('Serie');
        console.log(`POST ${body.length} B → serie nel foglio: ${S.getLastRow() - 1}`);
        send(200, out.text ?? out.getContent?.());
      }, delay);
    });
    return;
  }
  send(405, '');
}).listen(port, '127.0.0.1', () => {
  console.log(`CONFIG http://127.0.0.1:${port}/exec|${token}`);
});
