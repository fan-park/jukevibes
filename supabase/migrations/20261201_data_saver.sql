-- YouTube data saver: small player so YouTube streams at low quality. Per-room, host toggles it.
alter table public.rooms add column data_saver boolean not null default true;
-- Old cached YouTube results have no audio/video tag; drop them so the new ranking applies.
delete from public.search_cache where provider = 'youtube';
