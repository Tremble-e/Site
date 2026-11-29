-- Liste ordonnée des prérequis. Reprend les liens configurés auparavant.
begin;

alter table public.projects
    add column if not exists prerequisites_url text,
    add column if not exists prerequisites jsonb;

update public.projects
set prerequisites = case
    when nullif(btrim(prerequisites_url), '') is not null then
        jsonb_build_array(jsonb_build_object('name', 'Voir les prérequis', 'url', btrim(prerequisites_url)))
    else '[]'::jsonb
end
where prerequisites is null;

alter table public.projects
    alter column prerequisites set default '[]'::jsonb,
    alter column prerequisites set not null;

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conrelid = 'public.projects'::regclass and conname = 'projects_prerequisites_array'
    ) then
        alter table public.projects add constraint projects_prerequisites_array
            check (jsonb_typeof(prerequisites) = 'array');
    end if;
end
$$;

comment on column public.projects.prerequisites is 'Liste ordonnée d’objets avec un nom (name) et un lien (url).';

notify pgrst, 'reload schema';

commit;
