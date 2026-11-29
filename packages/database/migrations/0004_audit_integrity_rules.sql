-- Audit 2026-11-29 fixes (docs/audits/fix-tracking-phase-7.md). Database backstops for rules the
-- application also enforces, so a direct insert cannot bypass them.

-- F-03: a posted entry may not be dated on or before the end of ANY closed period (not only inside an
-- existing closed period row), nor before the books start once opening balances are posted.
CREATE OR REPLACE FUNCTION bms_journal_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_debit numeric;
  v_credit numeric;
  v_lines integer;
  v_closed_end date;
  v_books_start date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'posted' THEN
      RAISE EXCEPTION 'Posted journal entry % cannot be deleted; post a reversal instead', OLD.entry_no USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'posted' THEN
    -- The only permitted change to a posted entry is linking its reversal (once).
    IF OLD.reversed_by_id IS NULL AND NEW.reversed_by_id IS NOT NULL
       AND (NEW.entry_no, NEW.entry_date, NEW.status, NEW.total_debit, NEW.total_credit, NEW.description, NEW.currency)
         IS NOT DISTINCT FROM (OLD.entry_no, OLD.entry_date, OLD.status, OLD.total_debit, OLD.total_credit, OLD.description, OLD.currency) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Posted journal entry % is immutable; post a reversal or adjustment instead', OLD.entry_no USING ERRCODE = 'P0001';
  END IF;

  IF NEW.status = 'posted' THEN
    SELECT coalesce(sum(debit), 0), coalesce(sum(credit), 0), count(*)
      INTO v_debit, v_credit, v_lines
      FROM journal_lines WHERE entry_id = NEW.id;
    IF v_lines < 2 THEN
      RAISE EXCEPTION 'Journal entry % needs at least two lines', NEW.entry_no USING ERRCODE = 'P0001';
    END IF;
    IF v_debit <> v_credit THEN
      RAISE EXCEPTION 'Unbalanced journal entry %: debit % <> credit %', NEW.entry_no, v_debit, v_credit USING ERRCODE = 'P0001';
    END IF;
    IF v_debit = 0 THEN
      RAISE EXCEPTION 'Journal entry % has no amounts', NEW.entry_no USING ERRCODE = 'P0001';
    END IF;
    IF v_debit <> NEW.total_debit OR v_credit <> NEW.total_credit THEN
      RAISE EXCEPTION 'Journal entry % totals do not match its lines', NEW.entry_no USING ERRCODE = 'P0001';
    END IF;
    SELECT max(end_date) INTO v_closed_end FROM accounting_periods
      WHERE organization_id = NEW.organization_id AND status = 'closed';
    IF v_closed_end IS NOT NULL AND NEW.entry_date <= v_closed_end THEN
      RAISE EXCEPTION 'Accounting period for % is closed (books are closed through %)', NEW.entry_date, v_closed_end USING ERRCODE = 'P0001';
    END IF;
    SELECT books_start_date INTO v_books_start FROM finance_settings
      WHERE organization_id = NEW.organization_id AND opening_balance_entry_id IS NOT NULL;
    IF v_books_start IS NOT NULL AND NEW.entry_date < v_books_start THEN
      RAISE EXCEPTION 'Journal entry dated % is before the books start date %', NEW.entry_date, v_books_start USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- F-14: a journal line's party must exist in the same organization and match its party type.
CREATE OR REPLACE FUNCTION bms_journal_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
  v_postable boolean;
  v_org uuid;
  v_party_ok boolean;
BEGIN
  SELECT status INTO v_status FROM journal_entries WHERE id = coalesce(NEW.entry_id, OLD.entry_id);
  IF v_status = 'posted' THEN
    RAISE EXCEPTION 'Lines of a posted journal entry cannot be changed' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT is_postable, organization_id INTO v_postable, v_org FROM accounts WHERE id = NEW.account_id;
    IF v_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Account belongs to another organization' USING ERRCODE = 'P0001';
    END IF;
    IF NOT v_postable THEN
      RAISE EXCEPTION 'Header accounts cannot receive postings' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.party_id IS NOT NULL THEN
      v_party_ok := CASE NEW.party_type
        WHEN 'customer' THEN EXISTS (SELECT 1 FROM customers WHERE id = NEW.party_id AND organization_id = NEW.organization_id)
        WHEN 'supplier' THEN EXISTS (SELECT 1 FROM suppliers WHERE id = NEW.party_id AND organization_id = NEW.organization_id)
        WHEN 'employee' THEN EXISTS (SELECT 1 FROM employees WHERE id = NEW.party_id AND organization_id = NEW.organization_id)
        ELSE false
      END;
      IF NOT v_party_ok THEN
        RAISE EXCEPTION 'Journal line party does not exist in this organization' USING ERRCODE = 'P0001';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint

-- F-02: the receivable credit of a refund is part of its total.
ALTER TABLE sale_refunds ADD CONSTRAINT sale_refunds_receivable_credit_range CHECK (receivable_credit >= 0 AND receivable_credit <= total);
--> statement-breakpoint

-- F-05 / F-11: version the NSSF schemes of existing businesses that still carry the original seed
-- (a single un-versioned row per scheme). Rows a business has edited are left untouched.
INSERT INTO contribution_schemes (organization_id, code, name, employee_rate, employer_rate, wage_floor, wage_ceiling, currency, reduces_taxable_salary, applies_to, effective_from, legal_reference, notes, active)
SELECT organization_id, code, name, employee_rate, employer_rate, 600000, 1500000, currency, reduces_taxable_salary, applies_to, DATE '2026-11-01',
       legal_reference || '; band KHR 600,000–1,500,000 from Nov 2026 (Prakas 234/26) — verify', notes, active
FROM contribution_schemes
WHERE effective_to IS NULL AND effective_from < DATE '2026-11-01'
  AND ((code IN ('NSSF-OR', 'NSSF-HC') AND wage_floor IS NULL AND wage_ceiling IS NULL)
    OR (code = 'NSSF-PENSION' AND effective_from = DATE '2022-10-01' AND wage_floor = 600000 AND wage_ceiling = 1500000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE contribution_schemes
SET wage_floor = 400000, wage_ceiling = 1200000, effective_to = DATE '2026-10-31',
    notes = coalesce(notes || ' ', '') || 'Versioned by audit fix F-05/F-11: band KHR 400,000–1,200,000 until Oct 2026.'
WHERE effective_to IS NULL AND effective_from < DATE '2026-11-01'
  AND ((code IN ('NSSF-OR', 'NSSF-HC') AND wage_floor IS NULL AND wage_ceiling IS NULL)
    OR (code = 'NSSF-PENSION' AND effective_from = DATE '2022-10-01' AND wage_floor = 600000 AND wage_ceiling = 1500000));
