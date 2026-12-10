-- Customer groups are a paid feature (the owner's CRM decision: loyalty and groups are paid), so Pro and
-- Multi-branch sell them. Groups and members already made stay; changing or using them needs the feature.
INSERT INTO features (code, module_id, name, description)
SELECT 'crm.groups', m.id, 'Customer groups', 'Named lists of customers such as VIP or Wholesale, to find them and message them together.'
FROM modules m WHERE m.code = 'crm'
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO plan_features (plan_id, feature_id)
SELECT p.id, f.id FROM plans p JOIN features f ON f.code = 'crm.groups' WHERE p.code IN ('pro', 'multi_location')
ON CONFLICT DO NOTHING;
