import CustomerLoginForm from "./CustomerLoginForm.js";

export default function CustomerLoginPage() {
  return (
    <main className="mx-auto grid min-h-[calc(100dvh-4rem)] max-w-[76rem] place-items-center px-4 py-12">
      <div className="w-full max-w-[420px]">
        <section className="rounded-2xl border border-border bg-surface p-6 shadow-soft sm:p-8">
          <div className="mb-5 grid size-11 place-items-center rounded-xl bg-primary/10 text-primary">
            <span aria-hidden="true" className="material-symbols-outlined">vpn_key</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Customer sign in</h1>
          <p className="mt-2 text-sm leading-relaxed text-text-muted">Use your API key to check your token balance and request history.</p>
          <CustomerLoginForm />
        </section>
      </div>
    </main>
  );
}
