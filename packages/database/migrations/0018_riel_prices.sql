-- Plan prices in riel next to the dollar prices (docs/plans/cambodia-packages.md), set at ៛4,000 per dollar and
-- kept round so they can be paid exactly by KHQR. They are prices in their own right: administrators change
-- them in Plans & modules, and they do not follow the exchange rate. A plan that already has a riel price
-- keeps it. On a fresh database the seed adds them.
INSERT INTO plan_prices (plan_id, currency, amount, interval)
SELECT p.id, 'KHR', v.amount, v.interval FROM plans p JOIN (VALUES
  ('pro', 36000, 'month'), ('pro', 360000, 'year'),
  ('business', 100000, 'month'), ('business', 1000000, 'year'),
  ('multi_location', 48000, 'month'), ('multi_location', 480000, 'year'),
  ('payroll', 48000, 'month')
) AS v(plan_code, amount, interval) ON v.plan_code = p.code
WHERE NOT EXISTS (SELECT 1 FROM plan_prices x WHERE x.plan_id = p.id AND x.currency = 'KHR' AND x.interval = v.interval AND x.active);
