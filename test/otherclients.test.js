'use strict';
const test = require('node:test');
const assert = require('node:assert');
const X = require('../src/core/otherclients');

test('PuTTY: reg query output', () => {
  const text = [
    'HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\web%20server',
    '    HostName    REG_SZ    web.example.com',
    '    Protocol    REG_SZ    ssh',
    '    PortNumber    REG_DWORD    0x16',
    '    UserName    REG_SZ    deploy',
    '    PublicKeyFile    REG_SZ    C:\\keys\\web.ppk',
    '',
    'HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\serial',
    '    HostName    REG_SZ    COM1',
    '    Protocol    REG_SZ    serial',
    'HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Default%20Settings',
    '    Protocol    REG_SZ    ssh',
  ].join('\r\n');
  const r = X.parsePuttyRegQuery(text);
  assert.strictEqual(r.length, 1);
  assert.deepStrictEqual([r[0].name, r[0].alias, r[0].hostName, r[0].port, r[0].user, r[0].keyFile], ['web server', 'web-server', 'web.example.com', 22, 'deploy', 'C:\\keys\\web.ppk']);
});

test('MobaXterm: bookmarks, folders, key path', () => {
  const ini = ['[Bookmarks]', 'SubRep=', 'ImgNum=42', '[Bookmarks_1]', 'SubRep=prod\\db', 'ImgNum=41',
    'pg main=#109#0%10.0.0.5%2222%postgres%%-1%-1%%%%%0%0%0%C:\\k\\id_rsa%%-1%0%0%0%%1080%%0%0%1%#MobaFont%10%0%0%-1%15%236,236,236%30,30,30%180,180,180%0%-1%0%%xterm%-1%-1%_Std_Colors_0_%80%24%0%1%-1%<none>%%0%1%-1%0%0%0',
    'rdp box=#91#4%10.0.0.9%3389%', 'plain=#109#0%h.vm%22%%'].join('\n');
  const r = X.parseMobaXtermIni(ini);
  assert.strictEqual(r.length, 2);
  assert.deepStrictEqual([r[0].alias, r[0].hostName, r[0].port, r[0].user, r[0].folder, r[0].keyFile], ['pg-main', '10.0.0.5', 2222, 'postgres', 'prod/db', 'C:\\k\\id_rsa']);
  assert.strictEqual(r[1].hostName, 'h.vm');
  assert.strictEqual(r[1].user, undefined);
});
