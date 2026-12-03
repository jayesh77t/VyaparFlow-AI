# Multi-Turn Agent Context Memory & Clarification Continuation

Fix the AI Agent conversation orchestrator and clarification UI so multi-step requests preserve every previously stated detail (customer, product SKU, quantity, delivery date, discount, and warehouse) across clarification turns and resolve immediately once the missing detail is provided.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> All core workflow decisions were confirmed in clarification and govern this implementation:

- **Confirmed Decision 1 — Immediate Continuation**: Answering a clarification prompt (picking a SKU or naming/selecting a customer) immediately merges with previously captured request details and continues the workflow to completion or approval without asking for confirmation again.
- **Confirmed Decision 2 — Ambiguous Product Handling**: Generic product terms like `"cement"` continue presenting the interactive SKU picker while preserving the customer, quantity, and order parameters from the original turn.
- **Confirmed Decision 3 — Customer Clarification UX**: When a customer is missing or unrecognized, the agent displays clickable customer quick-select options alongside supporting typed customer replies.

---

## 1. Overview & Core Concept

- **What It Does**: Eliminates repetitive back-and-forth loops in multi-turn AI Agent chats by persisting pending workflow state between clarification pauses and merging follow-up replies deterministically on the backend.
- **Target Audience / Persona**: Sales executives, dispatch coordinators, and business owners placing multi-line or Hinglish/English orders through the AI Agent Workspace.
- **Key Value**: A two-step request like `"Send 10 bags of cement to Sharma Traders"` → clicking `UltraTech Cement 50kg Bag` completes immediately with the full 10-bag order draft for Sharma Traders in a single follow-up click instead of dropping the customer or resetting quantity to 1.

---

## 2. User Experience & Visual Design

- **Key User Flows**:
  1. **SKU Ambiguity Resolution**: User sends `"Send 10 bags of cement to Sharma Traders"`. Agent resolves Sharma Traders, detects multiple cement SKUs, pauses with the SKU picker (`UltraTech`, `ACC`, `Ambuja`), and stores the pending customer, quantity (`10`), and order preferences. When the user clicks a SKU card (or types the SKU name), the agent immediately resumes with `Sharma Traders` + `10 × UltraTech Cement` and runs stock, credit, rules, and draft creation.
  2. **Missing or Unmatched Customer Resolution**: When an order request specifies products without a customer (or names an unknown customer), the agent asks which customer to prepare the draft for and presents up to 5 clickable customer quick-select buttons (`Name · Code · City`) inside the assistant card. Clicking a customer button or typing a customer name immediately binds the customer to the pending resolved products and continues execution.
  3. **Natural Follow-Up Replies**: Even when users type short replies (`"Sharma Traders"`, `"to Sharma Traders"`, `"UltraTech Cement"`), recent conversation history and stored run context prevent intent drift or quantity loss.
- **Visual Identity & Theme**:
  - **Aesthetic Direction**: Matches the clean light enterprise workspace (`#FFFFFF` message cards on `#F8FAFC` canvas, `1px solid #E2E8F0` borders, `#4338CA` primary Indigo accent).
  - **Interactive Quick-Select Buttons**: Customer quick-select options inside assistant clarification cards follow the exact compact full-width button structure used by SKU clarification buttons (`#FFFFFF` background, `#E2E8F0` border, `#4338CA` hover highlight, `Plus Jakarta Sans` customer name paired with `JetBrains Mono` customer code and city metadata). Zero decorative dots or static pill enclosures.
- **Interactive Feedback**: Clicking a SKU or customer button disables duplicate submissions during the request, posts the user selection bubble immediately, and streams real-time step updates in the Execution Trace panel.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Deterministic Server-Side Context Merging Over LLM-Only Memory**
  - *Chosen Approach*: Load the latest prior run's structured extraction and resolved business context (`customer`, `products`, `resolvedItems`, `delivery_request`, `discount_requested_pct`, `warehouse_preference`, `intent`) when the active conversation is resuming from `waiting_for_clarification`, and merge them deterministically with the new turn's extracted entities and explicit selection IDs. Also fix conversation history loading to fetch the *most recent* messages rather than the oldest 8.
  - *Why*: Relying solely on LLM prompt history still risks dropping quantities (e.g., defaulting `10` back to `1`) or misclassifying a 2-word reply (`"Sharma Traders"`) as a non-order query. Deterministic merging guarantees zero entity or quantity loss across turns.
  - *Alternatives Considered*: Only tweaking the LLM system prompt; rejected because short follow-up replies lack explicit verb context and still fail sporadically across models.
- **Decision 2 — Explicit Selection Payloads for SKU and Customer Buttons**
  - *Chosen Approach*: Pass structured selection identifiers (`__productId`, `__productQuery`, `__quantity`, `__customerId`) alongside the readable confirmation text when a user clicks a SKU or customer quick-select option.
  - *Why*: Avoids brittle string-matching between the clicked label and re-extracted product query text, ensuring exact SKU and customer binding even when product names contain pack sizes or codes.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

- **Architecture & Continuation Flow**:

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Agent Workspace UI                                                       │
│  ├─ SKU Clarification Card ──▶ sends human text + __productId/__quantity │
│  ├─ Customer Clarification Card ──▶ quick-select buttons + text input    │
└────────────────────────────────────┬─────────────────────────────────────┘
                                     │ POST /api/agent/runs
                                     ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ Backend Workflow Orchestrator                                            │
│  1. Fetch recent conversation turns (newest first, reversed)             │
│  2. Load prior waiting_for_clarification run state (customer, items, qty)│
│  3. Extract new turn intent & entities with recent context               │
│  4. Deterministic State Merge:                                           │
│     • Preserve prior order intent on short clarification replies         │
│     • Apply explicit __customerId / __productId selections               │
│     • Carry forward missing customer, products, quantities, & terms      │
│  5. Resume Stock ─▶ Credit ─▶ Rules ─▶ Draft Order ─▶ Approval Gate      │
└──────────────────────────────────────────────────────────────────────────┘
```

- **Data Model & State**:
  - Uses existing `agent_runs` (`status`, `structured_request_json`, `business_context_json`) and `conversation_messages` (`metadata_json`) tables with zero schema migrations required.
  - Customer clarification messages enrich `metadata_json` with `customerCandidates` (`id`, `code`, `name`, `city`) and `resolvedItems` so either a button click or a typed reply restores the full order payload seamlessly.
- **Interactive Component & State Mapping**:
  - **SKU Candidate Buttons**: Clicking a button invokes `handleSend` with readable confirmation text plus structured `clarificationSelection` containing both the ambiguous query key and explicit product ID/quantity metadata.
  - **Customer Candidate Buttons**: Clicking a customer button invokes `handleSend` with the selected customer name and `__customerId`, while typing a customer name in the composer resolves via SIE customer search and merges with carried-over `resolvedItems`.
