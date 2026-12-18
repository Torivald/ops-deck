'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const TRV = require('../src/core/trivy');

test('trivy: validateTarget and buildArgv reject unsafe inputs', () => {
  assert.throws(() => TRV.buildArgv('image', ''));
  assert.throws(() => TRV.buildArgv('image', '-rf'));
  assert.throws(() => TRV.buildArgv('image', 'nginx;rm -rf /'));
  assert.throws(() => TRV.buildArgv('rm', '.'));

  const img = TRV.buildArgv('image', 'nginx:1.27-alpine', { severities: ['critical', 'high'], ignoreUnfixed: true });
  assert.deepStrictEqual(img, ['trivy', 'image', '--format', 'json', '--quiet', '--severity', 'CRITICAL,HIGH', '--ignore-unfixed', 'nginx:1.27-alpine']);

  const fsCmd = TRV.buildArgv('fs', '.');
  assert.deepStrictEqual(fsCmd, ['trivy', 'fs', '--format', 'json', '--quiet', '--scanners', 'vuln,misconfig,secret', '.']);

  const cfgCmd = TRV.buildArgv('config', 'deploy');
  assert.deepStrictEqual(cfgCmd, ['trivy', 'config', '--format', 'json', '--quiet', 'deploy']);
});

test('trivy: parseJson, filterFindings, toMarkdown and brokerSummary strip secret values', () => {
  const sample = '2026-06-01 WARN cache update\n' + JSON.stringify({
    ArtifactName: 'app:1.2',
    ArtifactType: 'container_image',
    Results: [
      {
        Target: 'app:1.2 (alpine 3.20)',
        Type: 'alpine',
        Vulnerabilities: [
          { VulnerabilityID: 'CVE-2025-0002', PkgName: 'openssl', InstalledVersion: '3.1.0', FixedVersion: '3.1.4', Severity: 'CRITICAL', Title: 'Buffer overflow' },
          { VulnerabilityID: 'CVE-2025-0001', PkgName: 'musl', InstalledVersion: '1.2.4', FixedVersion: '', Severity: 'MEDIUM', Title: 'Unfixed issue' },
        ],
      },
      {
        Target: 'Dockerfile',
        Type: 'dockerfile',
        Misconfigurations: [
          { ID: 'DS002', AVDID: 'AVD-DS-0002', Severity: 'HIGH', Status: 'FAIL', Title: 'Image user should not be root', Resolution: 'Add USER app', CauseMetadata: { StartLine: 12 } },
          { ID: 'DS001', Severity: 'LOW', Status: 'PASS', Title: 'Passed check' },
        ],
        Secrets: [
          { RuleID: 'generic-api-key', Category: 'Generic', Severity: 'CRITICAL', Title: 'API Key', StartLine: 4, Match: 'RAW_SECRET_NEVER_EXPOSE_987654' },
        ],
      },
    ],
  });

  const p = TRV.parseJson(sample);
  assert.strictEqual(p.ok, true);
  assert.strictEqual(p.counts.CRITICAL, 2);
  assert.strictEqual(p.counts.HIGH, 1);
  assert.strictEqual(p.counts.MEDIUM, 1);
  assert.strictEqual(p.counts.totalVulns, 2);
  assert.strictEqual(p.counts.fixableVulns, 1);
  assert.strictEqual(p.counts.totalMisconfigs, 1);
  assert.strictEqual(p.counts.totalSecrets, 1);

  const onlyFix = TRV.filterFindings(p, { onlyFixable: true, kind: 'vuln' });
  assert.strictEqual(onlyFix.vulnerabilities.length, 1);
  assert.strictEqual(onlyFix.vulnerabilities[0].id, 'CVE-2025-0002');

  const md = TRV.toMarkdown(p, { label: 'app:1.2', kind: 'image' });
  assert.ok(md.includes('CVE-2025-0002'));
  assert.ok(md.includes('DS002'));
  assert.ok(!md.includes('RAW_SECRET_NEVER_EXPOSE_987654'));

  const sum = JSON.stringify(TRV.brokerSummary(p));
  assert.ok(sum.includes('CVE-2025-0002'));
  assert.ok(!sum.includes('RAW_SECRET_NEVER_EXPOSE_987654'));
});

test('broker mcp.js registers read-only trivy_scan tool', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/broker/mcp.js'), 'utf8');
  assert.ok(src.includes("name: 'trivy_scan'"));
  assert.ok(src.includes("name === 'trivy_scan'"));
});
