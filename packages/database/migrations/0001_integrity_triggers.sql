-- Integrity guarantees enforced by the database itself (defense in depth for
-- the application-level rules in the accounting and inventory services).

-- 1. Append-only ledgers ------------------------------------------------------
CREATE OR REPLACE FUNCTION bms_forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER inventory_movements_append_only BEFORE UPDATE OR DELETE ON inventory_movements
  FOR EACH ROW EXECUTE FUNCTION bms_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION bms_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER sales_no_delete BEFORE DELETE ON sales
  FOR EACH ROW EXECUTE FUNCTION bms_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER sale_refunds_no_delete BEFORE DELETE ON sale_refunds
  FOR EACH ROW EXECUTE FUNCTION bms_forbid_mutation();
--> statement-breakpoint

-- 2. Journal entries: balanced on posting, immutable once posted --------------
CREATE OR REPLACE FUNCTION bms_journal_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_debit numeric;
  v_credit numeric;
  v_lines integer;
  v_closed integer;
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
    SELECT count(*) INTO v_closed FROM accounting_periods
      WHERE organization_id = NEW.organization_id AND status = 'closed'
        AND NEW.entry_date BETWEEN start_date AND end_date;
    IF v_closed > 0 THEN
      RAISE EXCEPTION 'Accounting period for % is closed', NEW.entry_date USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_guard BEFORE INSERT OR UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION bms_journal_entry_guard();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION bms_journal_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
  v_postable boolean;
  v_org uuid;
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
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION bms_journal_line_guard();
--> statement-breakpoint

-- 3. Inventory balances must stay consistent with organization ownership -----
CREATE OR REPLACE FUNCTION bms_inventory_tenant_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM products WHERE id = NEW.product_id AND organization_id = NEW.organization_id)
     OR NOT EXISTS (SELECT 1 FROM locations WHERE id = NEW.location_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Product or location belongs to another organization' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER inventory_movements_tenant BEFORE INSERT ON inventory_movements
  FOR EACH ROW EXECUTE FUNCTION bms_inventory_tenant_guard();
--> statement-breakpoint
CREATE TRIGGER inventory_balances_tenant BEFORE INSERT ON inventory_balances
  FOR EACH ROW EXECUTE FUNCTION bms_inventory_tenant_guard();
