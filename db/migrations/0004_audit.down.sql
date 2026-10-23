-- Reversão da 0004: a trilha de auditoria sai inteira.
drop table if exists audit_events;
drop function if exists audit_events_immutable();
