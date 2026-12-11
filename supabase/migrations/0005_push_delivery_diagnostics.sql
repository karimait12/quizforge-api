-- Keep the exact token used for a delivery so failed push receipts
-- (DeviceNotRegistered) can remove only that token from push_tokens.
alter table public.notification_deliveries
  add column if not exists push_token text;

create index if not exists idx_deliveries_ticket
  on public.notification_deliveries(provider_message_id);
