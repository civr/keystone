-- The look of Bastion and Nimbus. Colours somebody chose stay; only the old
-- defaults, saved along with a name or logo, move to the new ones.
update branding set data = data || '{"accent": "#0078d4"}' where data->>'accent' = '#0f6cbd';
update branding set data = data || '{"background": "#fafafa"}' where data->>'background' = '#f5f5f5';
