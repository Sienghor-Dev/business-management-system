-- Three plans (docs/plans/three-plans.md):
--   Free          $0
--   Pro           $9/month  ($90/year,  ៛36,000 / ៛360,000)  = every feature, one branch, 20 users
--   Multi-branch  $19/month ($190/year, ៛76,000 / ៛760,000)  = every feature, unlimited branches and users
-- Business ($25) is folded into Pro, and Multi-branch stops being an add-on and becomes the top plan.
-- On a fresh database these statements find no Business plan and change nothing: the seed creates the catalogue.
-- On an existing one Pro gains everything Business sold, live Business subscriptions move to Pro, and
-- Multi-branch gains everything Pro sells. No data or access is removed.

-- Pro sells everything Business sold (including features administrators added to Business).
INSERT INTO plan_features (plan_id, feature_id)
SELECT pro.id, pf.feature_id FROM plans pro
JOIN plans business ON business.code = 'business'
JOIN plan_features pf ON pf.plan_id = business.id
WHERE pro.code = 'pro'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Multi-branch sells everything Pro sells.
INSERT INTO plan_features (plan_id, feature_id)
SELECT mb.id, pf.feature_id FROM plans mb
JOIN plans pro ON pro.code = 'pro'
JOIN plan_features pf ON pf.plan_id = pro.id
WHERE mb.code = 'multi_location' AND EXISTS (SELECT 1 FROM plans WHERE code = 'business')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Pro keeps Business's 20 users (a limit an administrator already changed is kept) and states its one branch.
UPDATE plan_limits SET limit_value = 20
WHERE limit_key = 'users.max' AND limit_value = 10 AND plan_id = (SELECT id FROM plans WHERE code = 'pro')
  AND EXISTS (SELECT 1 FROM plans WHERE code = 'business');
--> statement-breakpoint
INSERT INTO plan_limits (plan_id, limit_key, limit_value)
SELECT p.id, v.limit_key, v.limit_value FROM plans p JOIN (VALUES
  ('pro', 'locations.max', 1), ('pro', 'products.max', NULL::integer),
  ('multi_location', 'users.max', NULL::integer), ('multi_location', 'products.max', NULL::integer)
) AS v(plan_code, limit_key, limit_value) ON v.plan_code = p.code
WHERE EXISTS (SELECT 1 FROM plans WHERE code = 'business')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Multi-branch moves from $12 to $19. Prices are versioned: the old rows are deactivated, not changed, so a
-- subscription already on them keeps its price until an administrator renews it. A price an administrator had
-- already changed is kept.
UPDATE plan_prices SET active = false
WHERE active AND plan_id = (SELECT id FROM plans WHERE code = 'multi_location')
  AND (currency, interval, amount) IN (('USD', 'month', 12.0000), ('USD', 'year', 120.0000), ('KHR', 'month', 48000.0000), ('KHR', 'year', 480000.0000))
  AND EXISTS (SELECT 1 FROM plans WHERE code = 'business');
--> statement-breakpoint
INSERT INTO plan_prices (plan_id, currency, amount, interval)
SELECT p.id, v.currency, v.amount, v.interval FROM plans p JOIN (VALUES
  ('USD', 19.0000, 'month'), ('USD', 190.0000, 'year'), ('KHR', 76000.0000, 'month'), ('KHR', 760000.0000, 'year')
) AS v(currency, amount, interval) ON true
WHERE p.code = 'multi_location' AND EXISTS (SELECT 1 FROM plans WHERE code = 'business')
  AND NOT EXISTS (SELECT 1 FROM plan_prices x WHERE x.plan_id = p.id AND x.currency = v.currency AND x.interval = v.interval AND x.active);
--> statement-breakpoint
UPDATE plans SET
  description = 'Every feature for one shop: offline selling, tables, printers, loyalty, purchasing, expenses, accounting, tax and payroll.'
WHERE code = 'pro' AND EXISTS (SELECT 1 FROM plans WHERE code = 'business');
--> statement-breakpoint
UPDATE plans SET
  is_addon = false, sort_order = 20, trial_days = GREATEST(trial_days, 14),
  description = 'Everything in Pro for businesses with more than one shop or warehouse, with transfers and reports across branches.'
WHERE code = 'multi_location' AND EXISTS (SELECT 1 FROM plans WHERE code = 'business');
--> statement-breakpoint
UPDATE plans SET description = 'Payroll processing as a standalone add-on (included in Pro).'
WHERE code = 'payroll' AND EXISTS (SELECT 1 FROM plans WHERE code = 'business');
--> statement-breakpoint
-- Move live Business subscriptions to Pro, at Pro's price for the same billing interval and currency. A business
-- that already has a live Pro subscription keeps both: Pro now covers everything, and the Business subscription
-- keeps working on its retired plan until it ends.
WITH moved AS (
  UPDATE subscriptions s SET
    plan_id = pro.id,
    price_id = (
      SELECT np.id FROM plan_prices np JOIN plan_prices op ON op.id = s.price_id
      WHERE np.plan_id = pro.id AND np.interval = op.interval AND np.currency = op.currency AND np.active
      LIMIT 1
    ),
    updated_at = now()
  FROM plans business, plans pro
  WHERE business.code = 'business' AND pro.code = 'pro' AND s.plan_id = business.id
    AND s.status NOT IN ('cancelled', 'expired')
    AND NOT EXISTS (
      SELECT 1 FROM subscriptions x
      WHERE x.organization_id = s.organization_id AND x.plan_id = pro.id AND x.status NOT IN ('cancelled', 'expired')
    )
  RETURNING s.id, s.organization_id, s.status
)
INSERT INTO subscription_events (subscription_id, organization_id, event_type, from_status, to_status, note, data)
SELECT id, organization_id, 'plan_changed', status, status,
  'Moved to the Pro plan: every feature, lower price.',
  jsonb_build_object('fromPlan', 'business', 'toPlan', 'pro')
FROM moved;
--> statement-breakpoint
-- Activation requests not yet handled now ask for Pro.
UPDATE subscription_requests r SET plan_id = pro.id
FROM plans business, plans pro
WHERE business.code = 'business' AND pro.code = 'pro' AND r.plan_id = business.id AND r.status = 'open';
--> statement-breakpoint
-- Business is no longer sold. Subscriptions left on it keep working until they end.
UPDATE plans SET status = 'archived', is_public = false WHERE code = 'business';
