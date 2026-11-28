import { describe, expect, it } from 'vitest';
import {
  applyIncrementalDatasetMerge,
  computeBackoffMs,
  createDefaultIntelligenceConnection,
  exportDatasetToText,
  generateIdempotencyKey,
  generateSecureId,
  isAiStudioEditorLink,
  isDisallowedExternalTarget,
  PAANAGAM_ECOSYSTEM_APPS,
  parseIntelligenceConnectionPayload,
  validateCentralHubTarget,
} from '../lib/intelligenceConnection';
import { createDefaultWhatsAppConfig, validateWhatsAppDispatchCompliance } from '../engines/whatsappEngine';

describe('Paanagam Central Intelligence Connection System', () => {
  it('enforces single hub-and-spoke rule: POS connects exclusively to paanagam-intelligence', () => {
    const valid = validateCentralHubTarget({
      targetProjectId: 'paanagam-intelligence',
      endpointUrl: 'https://paanagam-intelligence.run.app/',
    });
    expect(valid.ok).toBe(true);
    expect(valid.normalizedUrl).toBe('https://paanagam-intelligence.run.app');

    // Direct connections to peer spokes must be blocked
    const sopDirect = validateCentralHubTarget({
      targetProjectId: 'paanagam-sop',
      endpointUrl: 'https://paanagam-sop.run.app',
    });
    expect(sopDirect.ok).toBe(false);
    expect(sopDirect.error).toContain('exclusively to Paanagam Intelligence');

    const websiteDirect = validateCentralHubTarget({
      targetProjectId: 'paanagam-website',
      endpointUrl: 'https://paanagam-website.run.app',
    });
    expect(websiteDirect.ok).toBe(false);

    // AI Studio editor links must never be accepted as API runtime endpoints
    expect(isAiStudioEditorLink(PAANAGAM_ECOSYSTEM_APPS['paanagam-intelligence'].aiStudioReferenceUrl)).toBe(true);
    const editorTarget = validateCentralHubTarget({
      targetProjectId: 'paanagam-intelligence',
      endpointUrl: 'https://aistudio.google.com/u/0/apps/7386f56b-34d5-4005-a1a8-985829db20a7',
    });
    expect(editorTarget.ok).toBe(false);
    expect(editorTarget.error).toContain('AI Studio editor URLs');
  });

  it('permanently excludes standalone WhatsApp CRM and Auth0 endpoints', () => {
    expect(isDisallowedExternalTarget('https://whatsapp-ai-crm-api.onrender.com')).toBe(true);
    expect(isDisallowedExternalTarget('github.com/jothyexports-ai/whatsapp')).toBe(true);
    expect(isDisallowedExternalTarget('https://dev-majbi7q6xe7tzekc.us.auth0.com')).toBe(true);

    const blockedUrl = validateCentralHubTarget({
      targetProjectId: 'paanagam-intelligence',
      endpointUrl: 'https://whatsapp-ai-crm-api.onrender.com',
    });
    expect(blockedUrl.ok).toBe(false);

    const blockedQr = parseIntelligenceConnectionPayload(
      JSON.stringify({
        hubProjectId: 'paanagam-intelligence',
        endpointUrl: 'https://whatsapp-ai-crm.example.com',
      })
    );
    expect(blockedQr.ok).toBe(false);
  });

  it('parses short connection codes, QR JSON, and config JSON while rejecting private keys', () => {
    const codeParsed = parseIntelligenceConnectionPayload(
      'png-int-4829',
      'https://intelligence-hub.run.app'
    );
    expect(codeParsed.ok).toBe(true);
    expect(codeParsed.connectionCode).toBe('PNG-INT-4829');
    expect(codeParsed.method).toBe('CODE');
    expect(codeParsed.endpointUrl).toBe('https://intelligence-hub.run.app');

    const qrParsed = parseIntelligenceConnectionPayload(
      JSON.stringify({
        hubProjectId: '7386f56b-34d5-4005-a1a8-985829db20a7',
        endpointUrl: 'https://intelligence-hub.run.app',
        code: 'INT-9910',
      })
    );
    expect(qrParsed.ok).toBe(true);
    expect(qrParsed.method).toBe('QR');

    const unsafeSecretJson = parseIntelligenceConnectionPayload(
      JSON.stringify({
        hubProjectId: 'paanagam-intelligence',
        endpointUrl: 'https://intelligence-hub.run.app',
        private_key: '-----BEGIN PRIVATE KEY-----',
      })
    );
    expect(unsafeSecretJson.ok).toBe(false);
    expect(unsafeSecretJson.error).toContain('Security block');
  });

  it('never fakes CONNECTED status without live verification', () => {
    const conn = createDefaultIntelligenceConnection('admin_uid');
    expect(conn.hubProjectId).toBe('paanagam-intelligence');
    expect(conn.status).toBe('DISCONNECTED');
    expect(conn.hubAiStudioAppId).toBe('7386f56b-34d5-4005-a1a8-985829db20a7');
    expect(conn.posAppId).toBe('fe1fa3f9-6c42-491a-9794-17c6c0726ae3');
  });

  it('protects locally modified records during incremental dataset merge', () => {
    const merged = applyIncrementalDatasetMerge({
      existingRows: [
        { id: 'rec_1', name: 'Local Custom Coffee', locallyModified: true, pricePaise: 4500 },
        { id: 'rec_2', name: 'Old Name', locallyModified: false, pricePaise: 3000 },
      ],
      incomingRows: [
        { id: 'rec_1', name: 'Remote SOP Name', pricePaise: 2500 },
        { id: 'rec_2', name: 'Updated SOP Name', pricePaise: 3000 },
        { id: 'rec_3', name: 'New Sukku Malli', pricePaise: 3500 },
      ],
    });
    expect(merged.skippedCount).toBe(1);
    expect(merged.updatedCount).toBe(1);
    expect(merged.insertedCount).toBe(1);
    const rec1 = merged.mergedRows.find((r) => r.id === 'rec_1');
    expect(rec1?.name).toBe('Local Custom Coffee');
    expect(rec1?.pricePaise).toBe(4500);
  });

  it('exports datasets cleanly to CSV/JSON and computes bounded retry backoff', () => {
    const csv = exportDatasetToText({
      format: 'csv',
      rows: [{ id: '1', name: 'Karupatti "Filter" Coffee', priceInr: 45 }],
    });
    expect(csv.extension).toBe('csv');
    expect(csv.content).toContain('"Karupatti ""Filter"" Coffee"');

    const json = exportDatasetToText({
      format: 'json',
      rows: [{ id: '1', name: 'Paanagam' }],
    });
    expect(json.extension).toBe('json');
    expect(JSON.parse(json.content)).toHaveLength(1);

    expect(computeBackoffMs(1)).toBe(15_000);
    expect(computeBackoffMs(4)).toBe(120_000);
    expect(computeBackoffMs(10)).toBe(300_000);

    const id1 = generateSecureId('sync');
    const id2 = generateSecureId('sync');
    expect(id1).not.toBe(id2);
    expect(generateIdempotencyKey(['MENU CATALOG', 'POS 01'])).toBe('menu_catalog:pos_01');
  });

  it('keeps WhatsApp integration disabled & mock-safe by default routing solely via Paanagam Intelligence', () => {
    const cfg = createDefaultWhatsAppConfig();
    expect(cfg.enabled).toBe(false);
    expect(cfg.mockMode).toBe(true);
    expect(cfg.gatewayProjectId).toBe('paanagam-intelligence');

    expect(Object.values(cfg.automations).every((a) => !a.enabled)).toBe(true);

    const noConsent = validateWhatsAppDispatchCompliance({
      config: cfg,
      phoneInput: '+919842211001',
      consentGiven: false,
      format: 'TEXT',
      language: 'bilingual',
      purposeCategory: 'TRANSACTIONAL',
    });
    expect(noConsent.allowed).toBe(false);

    const validUtility = validateWhatsAppDispatchCompliance({
      config: cfg,
      phoneInput: '+919842211001',
      consentGiven: true,
      format: 'TEMPLATE',
      language: 'bilingual',
      purposeCategory: 'TRANSACTIONAL',
    });
    expect(validUtility.allowed).toBe(true);
    expect(validUtility.requiresTemplate).toBe(true);
  });
});
