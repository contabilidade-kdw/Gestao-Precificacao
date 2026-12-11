do $$
declare
  function_definition text;
  firebase_function_definition text;
begin
  select pg_get_functiondef('public.finalize_quote(text, text)'::regprocedure)
  into function_definition;

  firebase_function_definition := replace(
    function_definition,
    'auth.uid()',
    'public.current_user_id()'
  );

  if firebase_function_definition is distinct from function_definition then
    execute firebase_function_definition;
  end if;
end;
$$;
