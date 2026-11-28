-- Ajoute uniquement le lien facultatif de la catégorie Prérequis.
-- À exécuter une fois dans l'éditeur SQL du projet Supabase.
-- Aucune application ni aucun lien n'est prérempli.
begin;

alter table public.projects
    add column if not exists prerequisites_url text;

comment on column public.projects.prerequisites_url is 'Lien facultatif vers les prérequis du projet ; un lien vide masque le bouton.';

notify pgrst, 'reload schema';

commit;
