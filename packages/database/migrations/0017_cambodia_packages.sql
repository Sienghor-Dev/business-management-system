-- Packages for Cambodia (docs/plans/cambodia-packages.md): the paid add-ons become two tiers on top of Free.
--   Pro      $9/month  ($90/year)  = Advanced POS + loyalty, unlimited products, 10 users
--   Business $25/month ($250/year) = Pro + Finance & Accounting, Tax and Payroll, 20 users
--   Multi-branch add-on $12/month ($120/year)
-- On a fresh database these statements find no Free plan and change nothing: the seed creates the catalogue.
-- On an existing one they create the tiers, move live Finance / Advanced POS / CRM & Loyalty subscriptions
-- into them, and retire those plans from sale. No data or access is removed.
INSERT INTO plans (code, name, description, is_default, is_addon, is_public, trial_days, sort_order)
SELECT v.code, v.name, v.description, false, false, true, 14, v.sort_order
FROM (VALUES
  ('pro', 'Pro', 'For cafés, restaurants and shops: sell offline, item options, tables and open bills, receipt and kitchen printers, cash drawer and loyalty points.', 10),
  ('business', 'Business', 'Everything in Pro plus purchasing, expenses, accounting, cash & bank, tax and payroll — for registered businesses that keep proper books.', 20)
) AS v(code, name, description, sort_order)
WHERE EXISTS (SELECT 1 FROM plans WHERE code = 'free')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
-- Each tier holds at least what the plans it replaces held (including any features administrators added to them).
INSERT INTO plan_features (plan_id, feature_id)
SELECT p.id, f.id FROM plans p JOIN features f ON f.code IN (
  'pos_advanced.offline', 'pos_advanced.options', 'pos_advanced.tables', 'pos_advanced.hardware', 'crm.loyalty'
) WHERE p.code IN ('pro', 'business')
UNION
SELECT p.id, f.id FROM plans p JOIN features f ON f.code IN (
  'finance.purchasing', 'finance.costing', 'finance.expenses', 'finance.ledger', 'finance.cash_bank',
  'finance.cash_closing', 'finance.closing', 'finance.receivables', 'finance.reports',
  'tax.engine', 'tax.reports', 'payroll.core'
) WHERE p.code = 'business'
UNION
SELECT p.id, pf.feature_id FROM plans p
JOIN plans old ON old.code IN ('pos_advanced', 'crm') OR (p.code = 'business' AND old.code = 'finance')
JOIN plan_features pf ON pf.plan_id = old.id
WHERE p.code IN ('pro', 'business')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO plan_limits (plan_id, limit_key, limit_value)
SELECT p.id, v.limit_key, v.limit_value FROM plans p JOIN (VALUES
  ('pro', 'users.max', 10), ('pro', 'products.max', NULL::integer),
  ('business', 'users.max', 20), ('business', 'products.max', NULL::integer)
) AS v(plan_code, limit_key, limit_value) ON v.plan_code = p.code
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO plan_prices (plan_id, currency, amount, interval)
SELECT p.id, 'USD', v.amount, v.interval FROM plans p JOIN (VALUES
  ('pro', 9.0000, 'month'), ('pro', 90.0000, 'year'),
  ('business', 25.0000, 'month'), ('business', 250.0000, 'year'),
  ('multi_location', 120.0000, 'year')
) AS v(plan_code, amount, interval) ON v.plan_code = p.code
WHERE NOT EXISTS (SELECT 1 FROM plan_prices x WHERE x.plan_id = p.id AND x.interval = v.interval AND x.active);
--> statement-breakpoint
-- Multi-branch drops from the $15 placeholder to $12 (a price an administrator already changed is kept).
UPDATE plan_prices SET amount = 12.0000
WHERE interval = 'month' AND amount = 15.0000 AND plan_id = (SELECT id FROM plans WHERE code = 'multi_location');
--> statement-breakpoint
UPDATE plans SET name = 'Multi-branch', description = 'Run more than one store or warehouse, with transfers between them. Add it to any plan.', sort_order = 30
WHERE code = 'multi_location';
--> statement-breakpoint
UPDATE plans SET sort_order = 40 WHERE code = 'payroll';
--> statement-breakpoint
-- The first tier reads as "Free" next to Pro and Business ("Everything in Free, plus …").
UPDATE plans SET name = 'Free', description = 'Sell, track stock and know your customers: products, inventory, point of sale, customer profiles and reports.'
WHERE code = 'free' AND name = 'Free — Stock Management';
--> statement-breakpoint
-- Move live subscriptions: Finance -> Business, Advanced POS and CRM & Loyalty -> Pro. A business can hold one
-- live subscription per plan, so when two old ones map to the same tier the stronger one moves (paid before trial,
-- then the later end date); the other stays on its retired plan and keeps its access until it runs out.
WITH mapping(old_code, new_code) AS (VALUES ('finance', 'business'), ('pos_advanced', 'pro'), ('crm', 'pro')),
candidates AS (
  SELECT s.id, s.organization_id, s.status, s.price_id, np.id AS new_plan_id, op.code AS old_code, np.code AS new_code,
    row_number() OVER (
      PARTITION BY s.organization_id, np.id
      ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'past_due' THEN 1 WHEN 'grace_period' THEN 2 WHEN 'trial' THEN 3 ELSE 4 END,
        COALESCE(s.current_period_end, s.trial_ends_at) DESC NULLS LAST, s.created_at
    ) AS rank
  FROM subscriptions s
  JOIN plans op ON op.id = s.plan_id
  JOIN mapping m ON m.old_code = op.code
  JOIN plans np ON np.code = m.new_code
  WHERE s.status NOT IN ('cancelled', 'expired')
    AND NOT EXISTS (
      SELECT 1 FROM subscriptions x
      WHERE x.organization_id = s.organization_id AND x.plan_id = np.id AND x.status NOT IN ('cancelled', 'expired')
    )
),
moved AS (
  UPDATE subscriptions s SET
    plan_id = c.new_plan_id,
    price_id = (
      SELECT np.id FROM plan_prices np JOIN plan_prices op ON op.id = s.price_id
      WHERE np.plan_id = c.new_plan_id AND np.interval = op.interval AND np.currency = op.currency AND np.active
      LIMIT 1
    ),
    updated_at = now()
  FROM candidates c
  WHERE c.id = s.id AND c.rank = 1
  RETURNING s.id, s.organization_id, s.status, c.old_code, c.new_code
)
INSERT INTO subscription_events (subscription_id, organization_id, event_type, from_status, to_status, note, data)
SELECT id, organization_id, 'plan_changed', status, status,
  'Moved to the new ' || CASE new_code WHEN 'pro' THEN 'Pro' ELSE 'Business' END || ' plan: same or more features, lower price.',
  jsonb_build_object('fromPlan', old_code, 'toPlan', new_code)
FROM moved;
--> statement-breakpoint
-- Activation requests not yet handled now ask for the tier.
UPDATE subscription_requests r SET plan_id = np.id
FROM plans op
JOIN (VALUES ('finance', 'business'), ('pos_advanced', 'pro'), ('crm', 'pro')) AS m(old_code, new_code) ON m.old_code = op.code
JOIN plans np ON np.code = m.new_code
WHERE r.plan_id = op.id AND r.status = 'open';
--> statement-breakpoint
-- The old add-ons are no longer sold. Subscriptions left on them (history, or the second of two) keep working.
UPDATE plans SET status = 'archived', is_public = false
WHERE code IN ('finance', 'pos_advanced', 'crm') AND EXISTS (SELECT 1 FROM plans WHERE code = 'business');
