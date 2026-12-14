import test from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { localClients } from '../local-clients.mjs';

test('finance backfill preserves legacy periods, ambiguous years, allocations, and expense history', () => {
  localClients(); // Validate the fixed local API and Docker container identity first.
  const candidates = process.platform === 'win32' ? [path.join(process.env.LOCALAPPDATA || '', 'Programs/DockerDesktop/resources/bin/docker.exe'),
    'C:/Program Files/Docker/Docker/resources/bin/docker.exe'] : [];
  const docker = candidates.find(candidate => existsSync(candidate)) || 'docker';
  const migration = readFileSync('supabase/migrations/20261025205337_member_finance_workflows.sql','utf8');
  const cycleEnd = migration.indexOf('CREATE FUNCTION private.guard_annual_budget_cycle()');
  const expenseStart = migration.indexOf('ALTER TABLE public.budget_transactions ALTER COLUMN');
  const expenseEnd = migration.indexOf('CREATE OR REPLACE FUNCTION private.guard_budget_transaction_lifecycle()');
  if (cycleEnd < 0 || expenseStart < cycleEnd || expenseEnd < expenseStart) throw new Error('Review the finance migration test boundaries.');
  const backfill = (migration.slice(0,cycleEnd) + migration.slice(expenseStart,expenseEnd))
    .replaceAll('public.budget_','pg_temp.budget_').replaceAll('public.profiles','pg_temp.profiles');
  const sql = `BEGIN;
    CREATE TEMP TABLE profiles(user_id uuid PRIMARY KEY);
    CREATE TEMP TABLE budget_cycles(id uuid PRIMARY KEY,name text,start_date date,end_date date,is_active boolean);
    INSERT INTO budget_cycles VALUES
      ('00000000-0000-4000-8000-000000000001','Annual 2026','2026-01-01','2026-12-31',true),
      ('00000000-0000-4000-8000-000000000002','Legacy 2024/25','2024-08-01','2025-07-31',false),
      ('00000000-0000-4000-8000-000000000003','Duplicate 2025 A','2025-01-01','2025-12-31',false),
      ('00000000-0000-4000-8000-000000000004','Duplicate 2025 B','2025-01-01','2025-12-31',false);
    CREATE TEMP TABLE budget_accounts(id uuid PRIMARY KEY,cycle_id uuid,allocated_amount numeric(10,2));
    INSERT INTO budget_accounts SELECT id,id,1234.56 FROM budget_cycles;
    CREATE TEMP TABLE budget_transactions(id uuid PRIMARY KEY,budget_account_id uuid NOT NULL,
      transaction_date date,status text,amount numeric(10,2),is_house_card boolean,submitted_by uuid,created_at timestamptz DEFAULT now());
    INSERT INTO budget_transactions(id,budget_account_id,transaction_date,status,amount,is_house_card)
      SELECT id,id,'2024-12-30','reimbursed',42.23,false FROM budget_accounts;
    CREATE TEMP TABLE original_cycles AS TABLE budget_cycles;
    CREATE TEMP TABLE original_accounts AS TABLE budget_accounts;
    CREATE TEMP TABLE original_expenses AS SELECT id,budget_account_id,transaction_date,status,amount,is_house_card FROM budget_transactions;
    ${backfill}
    DO $$ BEGIN
      IF (SELECT count(*) FROM pg_temp.budget_cycles) <> 4 THEN RAISE EXCEPTION 'Periods were lost'; END IF;
      IF (SELECT count(*) FROM pg_temp.budget_cycles WHERE year IS NOT NULL) <> 1 THEN RAISE EXCEPTION 'Ambiguous years were silently merged'; END IF;
      IF (SELECT year FROM pg_temp.budget_cycles WHERE name='Annual 2026') <> 2026 THEN RAISE EXCEPTION 'Annual year not recognized'; END IF;
      IF EXISTS (SELECT id,name,start_date,end_date,is_active FROM pg_temp.budget_cycles EXCEPT SELECT * FROM original_cycles) THEN RAISE EXCEPTION 'Period history changed'; END IF;
      IF EXISTS (SELECT * FROM pg_temp.budget_accounts EXCEPT SELECT * FROM original_accounts) THEN RAISE EXCEPTION 'Allocations changed'; END IF;
      IF EXISTS (SELECT id,budget_account_id,transaction_date,status,amount,is_house_card FROM pg_temp.budget_transactions EXCEPT SELECT * FROM original_expenses) THEN RAISE EXCEPTION 'Expenses changed'; END IF;
      IF (SELECT reporting_year FROM pg_temp.budget_transactions WHERE id='00000000-0000-4000-8000-000000000001') <> 2026 THEN RAISE EXCEPTION 'Annual expense lost its accounting year'; END IF;
      IF EXISTS (SELECT 1 FROM pg_temp.budget_transactions WHERE id<>'00000000-0000-4000-8000-000000000001' AND reporting_year<>2024) THEN RAISE EXCEPTION 'Legacy expense year changed'; END IF;
    END $$;
    ROLLBACK;`;
  execFileSync(docker,['exec','-i','supabase_db_portal-tests','psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-At'],
    {input:sql,encoding:'utf8',windowsHide:true});
});
