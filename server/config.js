export const APP_CONFIG = {
  slug: "rfpstuff",
  name: "RFPStuff",
  description: "Self-hosted response operations for RFPs, security questionnaires, reusable answers, evidence, and approvals.",
  port: 4220,
  dataEnv: "RFPSTUFF_DATA",
  dataFile: "rfpstuff.json",
  primaryCollection: "responseProjects",
  primaryLabel: "Response project",
  displayDateField: "dueDate",
  theme: { accent: "#6941c6", accentDark: "#29175c", highlight: "#f59e0b", danger: "#b42318" },
  workspaceFields: [
    { name: "organizationName", label: "Organization", type: "text", required: true },
    { name: "defaultSlaDays", label: "Default response SLA (days)", type: "number", min: 1, max: 365, required: true },
    { name: "reviewCadenceDays", label: "Answer review cadence (days)", type: "number", min: 7, max: 1095, required: true },
    { name: "riskPolicy", label: "Risk and evidence policy", type: "textarea", required: true },
    { name: "submissionNamingConvention", label: "Submission naming convention", type: "text", required: true }
  ],
  collections: [
    {
      key: "responseProjects",
      label: "Response Projects",
      navLabel: "Responses",
      singular: "Response project",
      prefix: "rsp",
      description: "Customer requests, accountable owners, deadlines, pipeline state, submission links, and outcomes.",
      displayField: "title",
      defaultSort: "dueDate:asc",
      filters: ["status", "requestType", "owner"],
      fields: [
        { name: "title", label: "Response title", type: "text", required: true },
        { name: "customer", label: "Customer", type: "text", required: true },
        { name: "requestType", label: "Request type", type: "select", options: ["RFP", "Security questionnaire", "Due diligence", "Renewal", "Proposal"], required: true },
        { name: "owner", label: "Response lead", type: "text", required: true },
        { name: "status", label: "Status", type: "select", options: ["Intake", "Drafting", "Review", "Submitted", "Won", "Lost"], required: true },
        { name: "receivedDate", label: "Received date", type: "date", required: true },
        { name: "dueDate", label: "Due date", type: "date", required: true },
        { name: "submissionUri", label: "Submission URI", type: "url" },
        { name: "winValue", label: "Potential value", type: "number", min: 0, required: true },
        { name: "notes", label: "Response notes", type: "textarea" }
      ]
    },
    {
      key: "questions",
      label: "Question Queue",
      navLabel: "Questions",
      singular: "Question",
      prefix: "qst",
      description: "Customer wording, answer drafting, writer and reviewer ownership, confidence, evidence, and review state.",
      displayField: "prompt",
      defaultSort: "dueDate:asc",
      filters: ["responseProjectId", "writer", "reviewer", "status", "confidence", "risk", "dueDate"],
      tableFields: ["responseProjectId", "prompt", "writer", "reviewer", "status", "confidence", "risk", "dueDate"],
      fields: [
        { name: "responseProjectId", label: "Response project", type: "relation", collection: "responseProjects", required: true },
        { name: "section", label: "Section", type: "text", required: true },
        { name: "prompt", label: "Customer question", type: "textarea", required: true },
        { name: "answer", label: "Draft answer", type: "textarea" },
        { name: "status", label: "Status", type: "select", options: ["Unassigned", "Drafting", "In review", "Needs changes", "Approved", "Submitted"], required: true },
        { name: "writer", label: "Writer", type: "text", required: true },
        { name: "reviewer", label: "Reviewer", type: "text", required: true },
        { name: "confidence", label: "Confidence", type: "select", options: ["Low", "Medium", "High"], required: true },
        { name: "risk", label: "Risk", type: "select", options: ["Low", "Medium", "High", "Critical"], required: true },
        { name: "libraryAnswerId", label: "Canonical answer", type: "relation", collection: "answerLibrary" },
        { name: "evidenceIds", label: "Supporting evidence", type: "relationMany", collection: "evidence" },
        { name: "sourceUri", label: "Customer source URI", type: "url" },
        { name: "dueDate", label: "Answer due date", type: "date", required: true }
      ]
    },
    {
      key: "answerLibrary",
      label: "Answer Library",
      navLabel: "Answer library",
      singular: "Canonical answer",
      prefix: "ans",
      description: "Reusable institutional knowledge with ownership, verification, review dates, sources, tags, and usage history.",
      displayField: "canonicalQuestion",
      defaultSort: "nextReviewDate:asc",
      filters: ["verificationState", "category", "owner"],
      fields: [
        { name: "canonicalQuestion", label: "Canonical question", type: "textarea", required: true },
        { name: "approvedAnswer", label: "Approved answer", type: "textarea", required: true },
        { name: "category", label: "Category", type: "select", options: ["Security", "Privacy", "Architecture", "AI governance", "Business continuity", "Commercial", "Company"], required: true },
        { name: "owner", label: "Content owner", type: "text", required: true },
        { name: "verificationState", label: "Verification state", type: "select", options: ["Draft", "Needs review", "Verified", "Retired"], required: true },
        { name: "tags", label: "Tags", type: "tags" },
        { name: "sourceUri", label: "Source URI", type: "url", required: true },
        { name: "evidenceIds", label: "Evidence", type: "relationMany", collection: "evidence" },
        { name: "lastReviewedDate", label: "Last reviewed", type: "date", required: true },
        { name: "nextReviewDate", label: "Next review", type: "date", required: true },
        { name: "usageCount", label: "Usage count", type: "number", min: 0, required: true }
      ]
    },
    {
      key: "evidence",
      label: "Evidence Register",
      navLabel: "Evidence",
      singular: "Evidence item",
      prefix: "evd",
      description: "Portable source records for certifications, policies, diagrams, reports, and questionnaire claims.",
      displayField: "title",
      defaultSort: "expiryDate:asc",
      filters: ["status", "evidenceType", "owner"],
      fields: [
        { name: "title", label: "Evidence title", type: "text", required: true },
        { name: "evidenceType", label: "Evidence type", type: "select", options: ["Certification", "Policy", "Architecture diagram", "Audit report", "Test result", "Customer reference", "Other"], required: true },
        { name: "owner", label: "Owner", type: "text", required: true },
        { name: "status", label: "Status", type: "select", options: ["Current", "Expiring", "Expired", "Under review"], required: true },
        { name: "sourceUri", label: "Source URI", type: "url", required: true },
        { name: "expiryDate", label: "Expiry date", type: "date", required: true },
        { name: "notes", label: "Evidence notes", type: "textarea" }
      ]
    },
    {
      key: "approvals",
      label: "Approval Register",
      navLabel: "Approvals",
      singular: "Approval",
      prefix: "apr",
      description: "Reviewer requests, decisions, comments, timestamps, and their linked customer questions.",
      displayField: "reviewer",
      defaultSort: "requestedDate:desc",
      filters: ["decision", "reviewer"],
      fields: [
        { name: "questionId", label: "Question", type: "relation", collection: "questions", required: true },
        { name: "reviewer", label: "Reviewer", type: "text", required: true },
        { name: "decision", label: "Decision", type: "select", options: ["Pending", "Approved", "Returned"], required: true },
        { name: "requestedDate", label: "Requested date", type: "date", required: true },
        { name: "decidedDate", label: "Decided date", type: "date" },
        { name: "comments", label: "Review comments", type: "textarea" }
      ]
    }
  ],
  metrics: [
    { key: "activeResponses", label: "Active responses", helper: "Intake through review", type: "countWhere", collection: "responseProjects", where: { status: ["Intake", "Drafting", "Review"] } },
    { key: "dueSoon", label: "Due in 14 days", helper: "Active response deadlines", type: "dueSoon", collection: "responseProjects", dateField: "dueDate", days: 14, where: { status: ["Intake", "Drafting", "Review"] } },
    { key: "reviewQueue", label: "Review queue", helper: "Answers awaiting decision", type: "countWhere", collection: "questions", where: { status: "In review" } },
    { key: "blockingQuestions", label: "Blocking answers", helper: "Not ready for submission", type: "countWhere", collection: "questions", where: { status: ["Unassigned", "Drafting", "In review", "Needs changes"] } },
    { key: "highRisk", label: "High-risk open", helper: "High or critical answers", type: "countWhere", collection: "questions", where: { risk: ["High", "Critical"], status: ["Unassigned", "Drafting", "In review", "Needs changes"] } },
    { key: "staleLibrary", label: "Stale answers", helper: "Past next-review date", type: "overdue", collection: "answerLibrary", dateField: "nextReviewDate", where: { verificationState: { not: "Retired" } } },
    { key: "approvalRate", label: "Answer approval", helper: "Approved active questions", type: "percentWhere", collection: "questions", where: { status: "Approved" }, format: "percent" }
  ],
  actions: [
    { key: "start-response", label: "Start drafting", collection: "responseProjects", field: "status", value: "Drafting", from: ["Intake"], activity: "started response drafting" },
    { key: "begin-response-review", label: "Begin review", collection: "responseProjects", field: "status", value: "Review", from: ["Drafting"], activity: "started response review" },
    { key: "submit-response", label: "Submit response", collection: "responseProjects", field: "status", from: ["Review"], effect: "submitResponse", confirm: "Submit this response? Every active question must already be approved or submitted.", activity: "submitted response project" },
    { key: "mark-won", label: "Mark won", collection: "responseProjects", field: "status", value: "Won", from: ["Submitted"], confirm: "Mark this response as won?", activity: "marked response won" },
    { key: "mark-lost", label: "Mark lost", collection: "responseProjects", field: "status", value: "Lost", from: ["Submitted"], confirm: "Mark this response as lost?", activity: "marked response lost" },
    { key: "reuse-library-answer", label: "Reuse canonical answer", collection: "questions", field: "status", from: ["Unassigned", "Drafting", "Needs changes"], effect: "reuseLibraryAnswer", confirm: "Replace this draft with its linked verified canonical answer?", activity: "reused canonical answer" },
    { key: "submit-answer", label: "Submit for review", collection: "questions", field: "status", from: ["Unassigned", "Drafting", "Needs changes"], effect: "submitQuestion", activity: "submitted answer for review" },
    { key: "approve-answer", label: "Approve answer", collection: "questions", field: "status", from: ["In review"], effect: "approveQuestion", confirm: "Approve this answer and close its pending review?", activity: "approved answer" },
    { key: "return-answer", label: "Return answer", collection: "questions", field: "status", from: ["In review", "Approved"], effect: "returnQuestion", notePrompt: "What must the writer change?", activity: "returned answer for changes" },
    { key: "verify-library", label: "Verify answer", collection: "answerLibrary", field: "verificationState", from: ["Draft", "Needs review", "Verified"], effect: "verifyLibrary", activity: "verified canonical answer" },
    { key: "retire-library", label: "Retire answer", collection: "answerLibrary", field: "verificationState", value: "Retired", from: ["Draft", "Needs review", "Verified"], confirm: "Retire this canonical answer from future reuse?", activity: "retired canonical answer" },
    { key: "verify-evidence", label: "Mark current", collection: "evidence", field: "status", value: "Current", from: ["Expiring", "Expired", "Under review"], activity: "verified evidence item" },
    { key: "approve-review", label: "Approve review", collection: "approvals", field: "decision", from: ["Pending"], effect: "approveReview", confirm: "Approve the linked answer?", activity: "approved answer review" },
    { key: "return-review", label: "Return review", collection: "approvals", field: "decision", from: ["Pending"], effect: "returnReview", notePrompt: "What must the writer change?", activity: "returned answer review" }
  ],
  seeds: {
    session: { userId: "usr_josh", userName: "Josh Storm", role: "admin" },
    workspace: {
      id: "workspace_rfpstuff",
      organizationName: "Northstar Software",
      defaultSlaDays: 10,
      reviewCadenceDays: 180,
      riskPolicy: "High and critical claims require current linked evidence before review. Security, privacy, and AI answers require an accountable reviewer before customer submission.",
      submissionNamingConvention: "{customer}-{request-type}-{due-date}-approved"
    },
    responseProjects: [
      { id: "rsp_northstar_bank", title: "Northstar Bank security and AI RFP", customer: "Northstar Bank", requestType: "RFP", owner: "Avery Stone", status: "Review", receivedDate: "2026-07-08", dueDate: "2026-07-22", submissionUri: "/responses/northstar-bank/final", winValue: 420000, notes: "Security, privacy, and responsible-AI sections are weighted heavily.", archivedAt: null, createdAt: "2026-07-08T13:00:00Z", updatedAt: "2026-07-15T12:00:00Z" },
      { id: "rsp_red_cedar", title: "Red Cedar Health vendor security questionnaire", customer: "Red Cedar Health", requestType: "Security questionnaire", owner: "Nadia Brooks", status: "Drafting", receivedDate: "2026-07-11", dueDate: "2026-07-18", submissionUri: "/responses/red-cedar/working", winValue: 185000, notes: "Customer requires evidence links for every high-risk answer.", archivedAt: null, createdAt: "2026-07-11T14:00:00Z", updatedAt: "2026-07-15T10:00:00Z" },
      { id: "rsp_great_lakes", title: "Great Lakes Transport renewal response", customer: "Great Lakes Transport", requestType: "Renewal", owner: "Avery Stone", status: "Submitted", receivedDate: "2026-06-28", dueDate: "2026-07-12", submissionUri: "/responses/great-lakes/submitted-v3", winValue: 260000, notes: "Submitted through the customer procurement portal on July 11.", archivedAt: null, createdAt: "2026-06-28T09:00:00Z", updatedAt: "2026-07-11T18:00:00Z" }
    ],
    questions: [
      { id: "qst_encryption", responseProjectId: "rsp_northstar_bank", section: "Information security", prompt: "Describe encryption for customer data at rest and in transit.", answer: "Customer data is encrypted in transit with TLS 1.2 or later and at rest with AES-256 managed keys. Key access is restricted, logged, and reviewed quarterly.", status: "Approved", writer: "Mira Patel", reviewer: "Jon Bell", confidence: "High", risk: "High", libraryAnswerId: "ans_encryption", evidenceIds: ["evd_soc2"], sourceUri: "/requests/northstar-bank/security.xlsx#Q18", dueDate: "2026-07-17", archivedAt: null, createdAt: "2026-07-09T09:00:00Z", updatedAt: "2026-07-14T17:00:00Z" },
      { id: "qst_ai_retention", responseProjectId: "rsp_northstar_bank", section: "Responsible AI", prompt: "Is customer content retained or used to train shared machine-learning models?", answer: "Customer content is retained only for the configured service period and is not used to train models shared across customers. Deletion requests follow the documented privacy operations process.", status: "In review", writer: "Leah Kim", reviewer: "Jon Bell", confidence: "High", risk: "Critical", libraryAnswerId: "ans_ai_retention", evidenceIds: ["evd_ai_policy"], sourceUri: "/requests/northstar-bank/ai-addendum.pdf", dueDate: "2026-07-17", archivedAt: null, createdAt: "2026-07-10T09:00:00Z", updatedAt: "2026-07-15T11:30:00Z" },
      { id: "qst_incident_notice", responseProjectId: "rsp_red_cedar", section: "Incident response", prompt: "How quickly will you notify us after confirming a security incident?", answer: "Northstar notifies affected customers without undue delay and within the contractual notification window after confirming impact.", status: "Drafting", writer: "Mira Patel", reviewer: "Jon Bell", confidence: "Medium", risk: "High", libraryAnswerId: "ans_incident_notice", evidenceIds: ["evd_ir_plan"], sourceUri: "/requests/red-cedar/portal#IR-12", dueDate: "2026-07-16", archivedAt: null, createdAt: "2026-07-12T09:00:00Z", updatedAt: "2026-07-15T09:00:00Z" },
      { id: "qst_sso", responseProjectId: "rsp_red_cedar", section: "Identity", prompt: "Do you support SAML single sign-on and automated provisioning?", answer: "SAML 2.0 single sign-on is supported. Automated provisioning is available through SCIM 2.0 for managed deployments.", status: "Needs changes", writer: "Leah Kim", reviewer: "Nadia Brooks", confidence: "Medium", risk: "Medium", libraryAnswerId: "ans_sso", evidenceIds: [], sourceUri: "/requests/red-cedar/portal#IAM-7", dueDate: "2026-07-16", archivedAt: null, createdAt: "2026-07-12T10:00:00Z", updatedAt: "2026-07-15T09:30:00Z" },
      { id: "qst_rto", responseProjectId: "rsp_great_lakes", section: "Business continuity", prompt: "State the recovery time and recovery point objectives for the service.", answer: "The production service targets a four-hour recovery time objective and a one-hour recovery point objective, supported by encrypted backups and annual recovery exercises.", status: "Submitted", writer: "Mira Patel", reviewer: "Nadia Brooks", confidence: "High", risk: "High", libraryAnswerId: "ans_business_continuity", evidenceIds: ["evd_bcp_test"], sourceUri: "/requests/great-lakes/renewal.docx#BCP", dueDate: "2026-07-10", archivedAt: null, createdAt: "2026-06-29T09:00:00Z", updatedAt: "2026-07-11T17:00:00Z" }
    ],
    answerLibrary: [
      { id: "ans_encryption", canonicalQuestion: "How is customer data encrypted?", approvedAnswer: "Customer data is encrypted in transit with TLS 1.2 or later and at rest with AES-256 managed keys. Key access is restricted, logged, and reviewed quarterly.", category: "Security", owner: "Mira Patel", verificationState: "Verified", tags: ["encryption", "keys", "tls"], sourceUri: "/knowledge/security/encryption", evidenceIds: ["evd_soc2"], lastReviewedDate: "2026-06-20", nextReviewDate: "2026-12-17", usageCount: 18, archivedAt: null, createdAt: "2026-01-12T09:00:00Z", updatedAt: "2026-06-20T16:00:00Z" },
      { id: "ans_ai_retention", canonicalQuestion: "Is customer content used for shared model training?", approvedAnswer: "Customer content is retained only for the configured service period and is not used to train models shared across customers. Deletion requests follow the documented privacy operations process.", category: "AI governance", owner: "Leah Kim", verificationState: "Verified", tags: ["ai", "training", "retention"], sourceUri: "/knowledge/ai/data-use", evidenceIds: ["evd_ai_policy"], lastReviewedDate: "2026-07-01", nextReviewDate: "2026-12-28", usageCount: 9, archivedAt: null, createdAt: "2026-03-05T09:00:00Z", updatedAt: "2026-07-01T14:00:00Z" },
      { id: "ans_incident_notice", canonicalQuestion: "What is the security incident notification window?", approvedAnswer: "Northstar notifies affected customers without undue delay and within the contractual notification window after confirming impact.", category: "Security", owner: "Mira Patel", verificationState: "Needs review", tags: ["incident", "notification"], sourceUri: "/knowledge/security/incident-notice", evidenceIds: ["evd_ir_plan"], lastReviewedDate: "2025-12-01", nextReviewDate: "2026-05-30", usageCount: 14, archivedAt: null, createdAt: "2025-06-01T09:00:00Z", updatedAt: "2025-12-01T12:00:00Z" },
      { id: "ans_sso", canonicalQuestion: "Which enterprise identity standards are supported?", approvedAnswer: "SAML 2.0 single sign-on and SCIM 2.0 provisioning are supported for managed deployments. Role mappings and deprovisioning are controlled by workspace administrators.", category: "Architecture", owner: "Leah Kim", verificationState: "Verified", tags: ["saml", "scim", "identity"], sourceUri: "/knowledge/architecture/identity", evidenceIds: [], lastReviewedDate: "2026-05-15", nextReviewDate: "2026-11-11", usageCount: 23, archivedAt: null, createdAt: "2025-09-01T09:00:00Z", updatedAt: "2026-05-15T13:00:00Z" },
      { id: "ans_business_continuity", canonicalQuestion: "What are the service recovery objectives?", approvedAnswer: "The production service targets a four-hour recovery time objective and a one-hour recovery point objective, supported by encrypted backups and annual recovery exercises.", category: "Business continuity", owner: "Nadia Brooks", verificationState: "Verified", tags: ["rto", "rpo", "continuity"], sourceUri: "/knowledge/continuity/recovery", evidenceIds: ["evd_bcp_test"], lastReviewedDate: "2026-04-22", nextReviewDate: "2026-10-19", usageCount: 11, archivedAt: null, createdAt: "2025-10-01T09:00:00Z", updatedAt: "2026-04-22T13:00:00Z" }
    ],
    evidence: [
      { id: "evd_soc2", title: "2026 SOC 2 Type II report", evidenceType: "Audit report", owner: "Jon Bell", status: "Current", sourceUri: "/evidence/audits/2026-soc2.pdf", expiryDate: "2027-04-30", notes: "Customer-facing report available under NDA.", archivedAt: null, createdAt: "2026-05-02T09:00:00Z", updatedAt: "2026-05-02T09:00:00Z" },
      { id: "evd_ai_policy", title: "Responsible AI data-use policy", evidenceType: "Policy", owner: "Leah Kim", status: "Current", sourceUri: "/evidence/policies/responsible-ai.pdf", expiryDate: "2027-01-15", notes: "Approved by privacy and security leadership.", archivedAt: null, createdAt: "2026-01-15T09:00:00Z", updatedAt: "2026-07-01T09:00:00Z" },
      { id: "evd_ir_plan", title: "Incident response and notification plan", evidenceType: "Policy", owner: "Mira Patel", status: "Expiring", sourceUri: "/evidence/policies/incident-response.pdf", expiryDate: "2026-08-01", notes: "Annual tabletop updates are being incorporated.", archivedAt: null, createdAt: "2025-08-01T09:00:00Z", updatedAt: "2026-07-10T09:00:00Z" },
      { id: "evd_bcp_test", title: "2026 recovery exercise results", evidenceType: "Test result", owner: "Nadia Brooks", status: "Current", sourceUri: "/evidence/continuity/2026-recovery-test.pdf", expiryDate: "2027-03-31", notes: "Recovery objectives were achieved in the March exercise.", archivedAt: null, createdAt: "2026-04-02T09:00:00Z", updatedAt: "2026-04-22T09:00:00Z" }
    ],
    approvals: [
      { id: "apr_encryption", questionId: "qst_encryption", reviewer: "Jon Bell", decision: "Approved", requestedDate: "2026-07-13", decidedDate: "2026-07-14", comments: "Confirmed against the current SOC 2 report.", archivedAt: null, createdAt: "2026-07-13T14:00:00Z", updatedAt: "2026-07-14T17:00:00Z" },
      { id: "apr_ai_retention", questionId: "qst_ai_retention", reviewer: "Jon Bell", decision: "Pending", requestedDate: "2026-07-15", decidedDate: "", comments: "", archivedAt: null, createdAt: "2026-07-15T11:30:00Z", updatedAt: "2026-07-15T11:30:00Z" },
      { id: "apr_sso", questionId: "qst_sso", reviewer: "Nadia Brooks", decision: "Returned", requestedDate: "2026-07-14", decidedDate: "2026-07-15", comments: "Clarify whether SCIM is included for this customer tier.", archivedAt: null, createdAt: "2026-07-14T14:00:00Z", updatedAt: "2026-07-15T09:30:00Z" }
    ],
    activity: [
      { id: "act_seed_1", actor: "Jon Bell", action: "approved answer", entityType: "questions", entityId: "qst_encryption", metadata: { prompt: "Describe encryption for customer data at rest and in transit." }, createdAt: "2026-07-14T17:00:00Z" },
      { id: "act_seed_2", actor: "Leah Kim", action: "submitted answer for review", entityType: "questions", entityId: "qst_ai_retention", metadata: { prompt: "Is customer content retained or used to train shared machine-learning models?" }, createdAt: "2026-07-15T11:30:00Z" }
    ]
  }
};
