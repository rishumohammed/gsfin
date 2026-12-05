-- 087_add_support_agent_role.sql
-- Ensure users.role supports support_agent and sub_admin roles

ALTER TABLE users MODIFY COLUMN role VARCHAR(50) NOT NULL;

