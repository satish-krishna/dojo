import type {
  KnowledgeDiffResponse,
  KnowledgeOverviewResponse,
  KnowledgeSystemDetailResponse,
} from './knowledge.models';

function svgDataUri(title: string, subtitle: string, lines: readonly string[]): string {
  const rows = lines
    .map(
      (line, index) =>
        `<text x="36" y="${156 + index * 28}" font-family="sans-serif" font-size="13" fill="#334155">${line}</text>`,
    )
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 320" width="640" height="320">
    <rect width="640" height="320" rx="12" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/>
    <rect x="0" y="0" width="640" height="44" rx="12" fill="#0f172a"/>
    <text x="20" y="27" font-family="sans-serif" font-size="14" font-weight="bold" fill="#f8fafc">${title}</text>
    <rect x="20" y="62" width="600" height="54" rx="8" fill="#ffffff" stroke="#e2e8f0"/>
    <text x="36" y="94" font-family="sans-serif" font-size="13" fill="#0f172a">${subtitle}</text>
    <rect x="20" y="128" width="600" height="170" rx="8" fill="#ffffff" stroke="#e2e8f0"/>
    ${rows}
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Clearly marked fictional sample fixtures used ONLY when the shell runs standalone without the
 * `.NET` Dojo host (for example during static previews or automated boot/responsive gates).
 */
export const SAMPLE_KNOWLEDGE_OVERVIEW: KnowledgeOverviewResponse = {
  systems: [
    {
      systemId: 'acme-billing',
      name: 'Sample Billing Core',
      owner: 'Sample Payments Team',
      domain: 'Finance (Sample)',
      summary:
        'Fictional fixture: manages customer invoices, single-instrument card payments, full refunds, and line-item partial refunds.',
      latestVersion: '1.1.0',
      availableVersions: ['1.0.0', '1.1.0'],
      latestSha256: 'sample-billing-110-hash',
      generatedAt: '2026-11-28T14:30:00Z',
      freshnessSlaDays: 30,
      sharePointUrl: 'https://example.sharepoint.com/sites/sample-kb/Shared%20Documents/acme-billing',
      tags: ['sample', 'billing', 'invoices', 'refunds'],
      capabilityCount: 3,
      gapCount: 2,
      screenshotCount: 2,
      userDownloadedVersion: '1.0.0',
      userDownloadedAt: '2026-10-20T09:00:00Z',
      updateAvailable: true,
    },
    {
      systemId: 'acme-claims',
      name: 'Sample Claims Portal',
      owner: 'Sample Customer Ops Team',
      domain: 'Operations (Sample)',
      summary:
        'Fictional fixture: captures customer dispute and service claims, validates linked invoices with Billing, and tracks resolution status.',
      latestVersion: '1.0.0',
      availableVersions: ['1.0.0'],
      latestSha256: 'sample-claims-100-hash',
      generatedAt: '2026-11-20T09:15:00Z',
      freshnessSlaDays: 30,
      sharePointUrl: 'https://example.sharepoint.com/sites/sample-kb/Shared%20Documents/acme-claims',
      tags: ['sample', 'claims', 'disputes', 'operations'],
      capabilityCount: 2,
      gapCount: 1,
      screenshotCount: 1,
      userDownloadedVersion: '1.0.0',
      userDownloadedAt: '2026-11-21T11:30:00Z',
      updateAvailable: false,
    },
  ],
  workspaces: [
    {
      workspaceId: 'ws-sample-billing-claims',
      name: 'Billing & Claims (Sample Workspace)',
      description: 'Combined multi-system bundle for invoice disputes, partial refunds, and claim verification.',
      systemIds: ['acme-billing', 'acme-claims'],
      articleIds: ['intent-writing-guide'],
      sharePointUrl: 'https://example.sharepoint.com/sites/sample-kb/Shared%20Documents/billing-and-claims',
      outdatedSystemCount: 1,
      updatedAt: '2026-11-28T14:30:00Z',
    },
  ],
  articles: [
    {
      articleId: 'intent-writing-guide',
      title: 'How to Draft Grounded Intents from Multi-System Context (Sample KB Article)',
      category: 'Playbooks',
      version: '1.0.0',
      owner: 'Sample Product Operations',
      summary:
        'Fictional sample KB article explaining how business teams use downloaded Knowledge Base folders in Claude to check what exists before drafting a new intent.',
      relatedSystems: ['acme-billing', 'acme-claims'],
      tags: ['sample', 'intent', 'claude', 'playbook'],
      bodyMarkdown:
        'Download the latest multi-system Knowledge Base bundle and open Claude Desktop or Claude Code inside that folder. Check workspace-manifest.json for freshness, ask what is possible, run a gap analysis, and draft an intent using the bundled draft-intent skill.',
      updatedAt: '2026-11-29T12:00:00Z',
      sha256: 'sample-article-hash',
    },
  ],
  landscape: {
    mermaidDiagram: [
      'flowchart LR',
      '    acme_billing["Sample Billing Core (v1.1.0)"]',
      '    acme_claims["Sample Claims Portal (v1.0.0)"]',
      '    acme_billing <-->|"Webhook + REST query (Customer ID, Invoice ID)"| acme_claims',
    ].join('\n'),
    landscapeMarkdown:
      'Auto-synthesized from Sample Billing Core (v1.1.0) and Sample Claims Portal (v1.0.0) using shared identifiers Customer ID and Invoice ID.',
    sharedConceptsMarkdown: 'Customer ID (CUST-XXXXXX) and Invoice ID (INV-YYYY-NNNNN) appear across both systems.',
    edges: [
      {
        fromSystemId: 'acme-billing',
        fromSystemName: 'Sample Billing Core',
        toSystemId: 'acme-claims',
        toSystemName: 'Sample Claims Portal',
        direction: 'bidirectional',
        mechanism: 'Webhook + REST query',
        sharedIdentifiers: ['Customer ID', 'Invoice ID'],
        summary:
          'Exposes invoice status to Claims, emits partial-refund settlement webhooks, and receives approved claim credit notifications.',
      },
    ],
    sharedConcepts: [
      {
        name: 'Customer ID',
        identifier: 'CUST-XXXXXX',
        systemIds: ['acme-billing', 'acme-claims'],
        systemNames: ['Sample Billing Core', 'Sample Claims Portal'],
        definitions: ['Canonical account identifier shared across Billing and Claims.'],
      },
      {
        name: 'Invoice ID',
        identifier: 'INV-YYYY-NNNNN',
        systemIds: ['acme-billing', 'acme-claims'],
        systemNames: ['Sample Billing Core', 'Sample Claims Portal'],
        definitions: ['Unique billing statement identifier referenced when filing billing-related claims.'],
      },
    ],
  },
  outdatedSystemsForUser: 1,
};

export const SAMPLE_SYSTEM_DETAILS: Readonly<Record<string, KnowledgeSystemDetailResponse>> = {
  'acme-billing': {
    availableVersions: ['1.0.0', '1.1.0'],
    userDownloadedVersion: '1.0.0',
    updateAvailable: true,
    current: {
      systemId: 'acme-billing',
      name: 'Sample Billing Core',
      version: '1.1.0',
      owner: 'Sample Payments Team',
      domain: 'Finance (Sample)',
      summary:
        'Fictional fixture: manages customer invoices, single-instrument card payments, full refunds, and line-item partial refunds.',
      tags: ['sample', 'billing', 'invoices', 'refunds'],
      sourceCommit: 'f9e8d7c',
      generatedAt: '2026-11-28T14:30:00Z',
      freshnessSlaDays: 30,
      sharePointUrl: 'https://example.sharepoint.com/sites/sample-kb/Shared%20Documents/acme-billing',
      sha256: 'sample-billing-110-hash',
      screenshots: [
        {
          id: 'invoice-overview',
          file: 'screenshots/invoice-overview.svg',
          title: 'Invoice Detail & Refund Screen (Sample)',
          caption: 'Fictional billing screen showing invoice status, line items, and refund actions.',
          capabilityIds: ['cap.acme-billing.invoice-issuance', 'cap.acme-billing.full-refund'],
          previewDataUrl: svgDataUri(
            'Sample Billing Core v1.1 — Invoice Detail (Fixture)',
            'INV-2026-00412 · CUST-001042 · Settled (90-day refund window)',
            [
              '1. Annual Service Subscription (Synthetic) — $300.00',
              '2. Priority Support Add-On (Synthetic) — $120.00',
              'Actions: Partial Refund | Full Refund',
            ],
          ),
        },
        {
          id: 'partial-refund-modal',
          file: 'screenshots/partial-refund-modal.svg',
          title: 'Partial Line-Item Refund Dialog (Sample)',
          caption: 'Fictional dialog allowing specialists to refund individual invoice lines up to remaining balance.',
          capabilityIds: ['cap.acme-billing.partial-refund'],
          previewDataUrl: svgDataUri(
            'Sample Billing Core v1.1 — Partial Refund Dialog (Fixture)',
            'Select individual invoice lines (Maximum 5 partial refunds per invoice)',
            [
              '[x] Priority Support Add-On — Refund $120.00',
              'Reason code: SERVICE_ADJUSTMENT',
              'Notify Sample Claims Portal webhook: Enabled',
            ],
          ),
        },
      ],
      capabilities: [
        {
          id: 'cap.acme-billing.invoice-issuance',
          name: 'Issue itemized customer invoice',
          domain: 'Invoicing',
          status: 'supported',
          summary: 'Creates a numbered invoice with one or more line items, tax calculation, and due date in USD.',
          actors: ['Billing Specialist', 'Automated Scheduler'],
          rules: ['Every invoice requires a valid Customer ID', 'Due date defaults to Net-30'],
          limits: ['Single currency per invoice (USD only)', 'Maximum 200 line items per invoice'],
          relatedSystems: ['acme-claims'],
          sharedConcepts: ['Customer ID', 'Invoice ID'],
          screenshotIds: ['invoice-overview'],
        },
        {
          id: 'cap.acme-billing.full-refund',
          name: 'Full invoice refund',
          domain: 'Refunds',
          status: 'supported',
          summary: 'Refunds 100% of a settled invoice back to the original payment card.',
          actors: ['Billing Specialist', 'Finance Approver'],
          rules: ['Original invoice must be settled', 'Requires a structured refund reason'],
          limits: ['Must be requested within 90 days of settlement'],
          relatedSystems: ['acme-claims'],
          sharedConcepts: ['Invoice ID'],
          screenshotIds: ['invoice-overview'],
        },
        {
          id: 'cap.acme-billing.partial-refund',
          name: 'Partial line-item refund',
          domain: 'Refunds',
          status: 'supported',
          summary: 'Refunds one or more individual line items on a settled invoice without voiding the full invoice.',
          actors: ['Billing Specialist', 'Finance Approver'],
          rules: ['Cannot exceed remaining unsettled balance', 'Notifies Claims when linked to an open claim'],
          limits: ['Must be requested within 90 days of settlement', 'Maximum 5 partial refunds per invoice'],
          relatedSystems: ['acme-claims'],
          sharedConcepts: ['Customer ID', 'Invoice ID'],
          screenshotIds: ['partial-refund-modal'],
        },
      ],
      knownGaps: [
        {
          id: 'gap.acme-billing.split-tender',
          name: 'Split payment across multiple cards',
          summary: 'An invoice can only be paid using one payment instrument.',
          workaround: 'Split the order into two separate invoices manually.',
          relatedSystems: [],
        },
        {
          id: 'gap.acme-billing.multi-currency',
          name: 'Multi-currency invoicing and refunds',
          summary: 'Invoices and refunds only operate in USD today.',
          workaround: 'Process non-USD customers through regional manual billing.',
          relatedSystems: ['acme-claims'],
        },
      ],
      integrations: [
        {
          targetSystemId: 'acme-claims',
          direction: 'bidirectional',
          mechanism: 'Webhook + REST query',
          sharedIdentifiers: ['Customer ID', 'Invoice ID'],
          summary:
            'Exposes invoice status to Claims, emits partial-refund settlement webhooks, and receives approved claim credit notifications.',
        },
      ],
      concepts: [
        {
          name: 'Customer ID',
          identifier: 'CUST-XXXXXX',
          definition: 'Canonical account identifier shared across Billing and Claims.',
        },
        {
          name: 'Invoice ID',
          identifier: 'INV-YYYY-NNNNN',
          definition: 'Unique billing statement identifier referenced when filing billing-related claims.',
        },
      ],
      markdownFiles: {
        'overview.md': [
          '# Sample Billing Core — Overview',
          '',
          'Sample Billing Core issues itemized USD invoices and handles full and partial line-item refunds within 90 days.',
          '',
          '```mermaid',
          'flowchart LR',
          '    REQ["Support Refund Request"] -->|"Check 90-day rule"| BIL["Sample Billing Core (v1.1.0)"]',
          '    BIL -->|"Human sign-off"| GATE["Finance Approver"]',
          '    GATE -->|"Approve"| PAY["Credit Note Issued"]',
          '```',
          '',
          '- Supports **partial line-item refunds** within 90 calendar days.',
          '- Shares canonical `Invoice ID` with **Sample Claims Portal**.',
        ].join('\n'),
        'changelog.md':
          '## v1.1.0\n\n- Added partial line-item refunds.\n- Extended refund window from 60 to 90 days.\n- Documented multi-currency settlement gap.',
      },
    },
  },
  'acme-claims': {
    availableVersions: ['1.0.0'],
    userDownloadedVersion: '1.0.0',
    updateAvailable: false,
    current: {
      systemId: 'acme-claims',
      name: 'Sample Claims Portal',
      version: '1.0.0',
      owner: 'Sample Customer Ops Team',
      domain: 'Operations (Sample)',
      summary:
        'Fictional fixture: captures customer dispute and service claims, validates linked invoices with Billing, and tracks resolution status.',
      tags: ['sample', 'claims', 'disputes', 'operations'],
      sourceCommit: '44c2e10',
      generatedAt: '2026-11-20T09:15:00Z',
      freshnessSlaDays: 30,
      sharePointUrl: 'https://example.sharepoint.com/sites/sample-kb/Shared%20Documents/acme-claims',
      sha256: 'sample-claims-100-hash',
      screenshots: [
        {
          id: 'claim-intake-form',
          file: 'screenshots/claim-intake-form.svg',
          title: 'Claim Intake & Invoice Link Screen (Sample)',
          caption: 'Fictional claims intake screen showing Customer ID lookup, Invoice ID link, and attachment limit.',
          capabilityIds: ['cap.acme-claims.intake', 'cap.acme-claims.invoice-verification'],
          previewDataUrl: svgDataUri(
            'Sample Claims Portal v1.0 — New Claim Intake (Fixture)',
            'Customer: CUST-001042 · Linked Invoice: INV-2026-00412 (Verified Settled)',
            [
              'Evidence attachments: up to 5 files (10 MB max each)',
              'Automatic duplicate check against Sample Billing Core',
              'Action: Log Claim',
            ],
          ),
        },
      ],
      capabilities: [
        {
          id: 'cap.acme-claims.intake',
          name: 'Submit customer claim with evidence',
          domain: 'Intake',
          status: 'supported',
          summary: 'Allows a customer or support specialist to log a claim with structured reason and supporting attachments.',
          actors: ['Customer', 'Support Specialist'],
          rules: ['Every claim must reference a valid Customer ID', 'Billing disputes require an Invoice ID'],
          limits: ['Up to 5 attachments per claim, maximum 10 MB each'],
          relatedSystems: ['acme-billing'],
          sharedConcepts: ['Customer ID', 'Invoice ID'],
          screenshotIds: ['claim-intake-form'],
        },
        {
          id: 'cap.acme-claims.invoice-verification',
          name: 'Automatic invoice status verification',
          domain: 'Verification',
          status: 'supported',
          summary: 'Queries Sample Billing Core in real time to verify invoice settlement status and remaining refundable balance.',
          actors: ['Support Specialist', 'Claims Engine'],
          rules: ['Blocks duplicate billing claim if invoice is already fully refunded'],
          limits: ['Read-only lookup; cannot trigger a refund directly without Billing approval'],
          relatedSystems: ['acme-billing'],
          sharedConcepts: ['Invoice ID'],
          screenshotIds: ['claim-intake-form'],
        },
      ],
      knownGaps: [
        {
          id: 'gap.acme-claims.bulk-csv-intake',
          name: 'Bulk claim upload via CSV',
          summary: 'Enterprise partners cannot upload multiple claims in one batch.',
          workaround: 'Log each claim individually through the intake form.',
          relatedSystems: [],
        },
      ],
      integrations: [
        {
          targetSystemId: 'acme-billing',
          direction: 'bidirectional',
          mechanism: 'REST query + Webhook listener',
          sharedIdentifiers: ['Customer ID', 'Invoice ID'],
          summary: 'Reads invoice settlement details from Billing and receives refund settlement updates to close resolved claims.',
        },
      ],
      concepts: [
        {
          name: 'Customer ID',
          identifier: 'CUST-XXXXXX',
          definition: 'Canonical account identifier used to look up customer history and invoices.',
        },
        {
          name: 'Invoice ID',
          identifier: 'INV-YYYY-NNNNN',
          definition: 'Invoice reference required when submitting a billing dispute claim.',
        },
        {
          name: 'Claim Case ID',
          identifier: 'CLM-YYYY-NNNN',
          definition: 'Unique tracking identifier for a customer claim from intake to closure.',
        },
      ],
      markdownFiles: {
        'overview.md': [
          '# Sample Claims Portal — Overview',
          '',
          'Sample Claims Portal captures customer claims and verifies linked billing invoices in real time.',
          '',
          '```mermaid',
          'flowchart LR',
          '    CUST["Customer"] --> PORTAL["Sample Claims Portal"]',
          '    PORTAL -->|"Verify Invoice ID"| BIL["Sample Billing Core"]',
          '```',
        ].join('\n'),
        'changelog.md': '## v1.0.0\n\n- Initial Knowledge Base snapshot.',
      },
    },
  },
};

export const SAMPLE_BILLING_DIFF: KnowledgeDiffResponse = {
  systemId: 'acme-billing',
  fromVersion: '1.0.0',
  toVersion: '1.1.0',
  addedCapabilities: [SAMPLE_SYSTEM_DETAILS['acme-billing'].current.capabilities[2]],
  changedCapabilities: [
    {
      id: 'cap.acme-billing.full-refund',
      name: 'Full invoice refund',
      beforeSummary: 'Refunds 100% of a settled invoice back to the original payment card.',
      afterSummary: 'Refunds 100% of a settled invoice back to the original payment card.',
      beforeLimits: ['Must be requested within 60 days of settlement'],
      afterLimits: ['Must be requested within 90 days of settlement'],
    },
  ],
  removedCapabilities: [],
  closedGaps: [
    {
      id: 'gap.acme-billing.partial-refund',
      name: 'Partial line-item refund',
      summary: 'Cannot refund individual line items without voiding and reissuing the entire invoice.',
      workaround: 'Issue a manual credit memo and adjust the next billing cycle.',
      relatedSystems: ['acme-claims'],
    },
  ],
  addedGaps: [SAMPLE_SYSTEM_DETAILS['acme-billing'].current.knownGaps[1]],
  changelogMarkdown:
    'Added Partial line-item refund (closing the previous gap), extended refund eligibility from 60 to 90 days, and documented Multi-currency invoicing as a known gap.',
};

export const SAMPLE_OUTDATED_MANIFEST_JSON = JSON.stringify(
  {
    schemaVersion: 1,
    workspaceName: 'My Local Billing & Claims Folder',
    generatedAt: '2026-10-20T09:00:00Z',
    systems: [
      { systemId: 'acme-billing', version: '1.0.0' },
      { systemId: 'acme-claims', version: '1.0.0' },
    ],
  },
  null,
  2,
);
