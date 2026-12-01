import Lumo.Locality
/-! Function parameter contravariance and the uncaptured-thunk (callScoped) exception.

A function takes one argument of type `P`; the callScoped parameter is `P = thunk []`: it accepts a
thunk of any locality and holds it only in the callee's call scope. Parameters are full types, so
the contravariant flip is exercised at higher order. -/
namespace Lumo.Modes
open Lumo.Locality

inductive FTy where
  | unit : FTy
  | thunk : List String → FTy
  | fn : FTy → FTy → FTy

def FTy.caps : FTy → List String
  | .unit => []
  | .thunk cs => cs
  | .fn P r => P.caps ++ r.caps

def FTyWF (Δ : Scopes) (T : FTy) : Prop := ∀ c ∈ T.caps, c ∈ snames Δ

inductive FExpr where
  | unit : FExpr
  | var : String → FExpr
  | use : String → FExpr
  | app : FExpr → FExpr → FExpr
  | withS : String → FExpr → FExpr

/-- The uncaptured-thunk exception: a callScoped target parameter needs a callScoped source
parameter. Only enforced when `strict`. -/
def ParamOk (strict : Bool) (P Q : FTy) : Prop :=
  strict = true → Q = .thunk [] → P = .thunk []

/-- `Sub strict S T`: a value of type S is assignable to T. Thunks: capture inclusion; functions:
parameters contravariant (plus `ParamOk`), results covariant. -/
inductive Sub (strict : Bool) : FTy → FTy → Prop where
  | unit : Sub strict .unit .unit
  | thunk : cs ⊆ ds → Sub strict (.thunk cs) (.thunk ds)
  | fn {P Q r1 r2} : Sub strict Q P → Sub strict r1 r2 → ParamOk strict P Q →
      Sub strict (.fn P r1) (.fn Q r2)

/-- An argument of type `A` for a parameter `P`: any thunk for a callScoped parameter, else assignable. -/
def ArgOk (strict : Bool) (P A : FTy) : Prop :=
  (P = .thunk [] ∧ ∃ cs, A = .thunk cs) ∨ Sub strict A P

/-- Typing with contravariant subsumption. `strict = false` drops the callScoped exception. -/
inductive HasTyC (strict : Bool) : Scopes → List (String × FTy) → FExpr → FTy → Prop where
  | unit : HasTyC strict Δ Γ .unit .unit
  | var : Γ.lookup x = some T → HasTyC strict Δ Γ (.var x) T
  | use : (c, false) ∈ Δ → HasTyC strict Δ Γ (.use c) (.thunk [c])
  | app : HasTyC strict Δ Γ f (.fn P r) → HasTyC strict Δ Γ a A → ArgOk strict P A →
      HasTyC strict Δ Γ (.app f a) r
  | withS : c ∉ snames Δ → HasTyC strict ((c, false) :: Δ) Γ b T → FTyWF Δ T →
      HasTyC strict Δ Γ (.withS c b) T
  | subsume : HasTyC strict Δ Γ e T → Sub strict T U → FTyWF Δ U → HasTyC strict Δ Γ e U

/-! ## Semantics: a value records the captures it actually holds.

A function value is a finite graph of (argument, result) samples; this keeps `Val` strictly
positive while still letting `Sem` speak about what a function returns for each argument. -/

inductive Val where
  | unit : Val
  | thunk : List String → Val
  | fn : List (Val × Val) → Val

/-- A callScoped parameter `thunk []` accepts a thunk of any captures; otherwise `S` must hold. -/
def Guard (P : FTy) (v : Val) (S : Prop) : Prop :=
  match P, v with
  | .thunk [], .thunk _ => True
  | _, _ => S

def Sem : FTy → Val → Prop
  | .unit, .unit => True
  | .thunk cs, .thunk a => a ⊆ cs
  | .fn P r, .fn g => ∀ p ∈ g, Guard P p.1 (Sem P p.1) → Sem r p.2
  | _, _ => False

/-- Semantics of a value in parameter position. -/
def SemP (P : FTy) (v : Val) : Prop := Guard P v (Sem P v)

def FnOkC (strict : Bool) (Δf : Scopes) (x κ : String) (R : FTy) (body : FExpr) : Prop :=
  κ ∉ snames Δf ∧ ∃ R0, HasTyC strict ((κ, false) :: Δf) [(x, .thunk [κ])] body R0 ∧
    Sub strict R0 R ∧ FTyWF Δf R

/-! ## Subtyping is a preorder -/

theorem sub_refl (s : Bool) (T : FTy) : Sub s T T := by
  induction T with
  | unit => exact .unit
  | thunk cs => exact .thunk (List.Subset.refl cs)
  | fn P r ihP ihr => exact .fn ihP ihr (fun _ h => h)

theorem sub_trans {s : Bool} {S T U : FTy} (h1 : Sub s S T) (h2 : Sub s T U) : Sub s S U := by
  induction T generalizing S U with
  | unit => cases h1; cases h2; exact .unit
  | thunk cs =>
    cases h1 with | thunk a => cases h2 with | thunk b => exact .thunk (List.Subset.trans a b)
  | fn P r ihP ihr =>
    cases h1 with
    | fn hPS hr ok1 =>
      cases h2 with
      | fn hUP hr' ok2 =>
        exact .fn (ihP hUP hPS) (ihr hr hr') (fun hs hU => ok1 hs (ok2 hs hU))

/-! ## Inversion -/

theorem inv_var {s Δ Γ x T} (h : HasTyC s Δ Γ (.var x) T) :
    ∃ T0, Γ.lookup x = some T0 ∧ Sub s T0 T := by
  generalize he : FExpr.var x = e at h
  induction h with
  | unit => cases he
  | var hl => cases he; exact ⟨_, hl, sub_refl _ _⟩
  | use => cases he
  | app => cases he
  | withS => cases he
  | subsume _ hs _ ih => obtain ⟨T0, h0, h1⟩ := ih he; exact ⟨T0, h0, sub_trans h1 hs⟩

theorem inv_use {s Δ Γ c T} (h : HasTyC s Δ Γ (.use c) T) :
    (c, false) ∈ Δ ∧ Sub s (.thunk [c]) T := by
  generalize he : FExpr.use c = e at h
  induction h with
  | unit => cases he
  | var => cases he
  | use hm => cases he; exact ⟨hm, sub_refl _ _⟩
  | app => cases he
  | withS => cases he
  | subsume _ hs _ ih => obtain ⟨h0, h1⟩ := ih he; exact ⟨h0, sub_trans h1 hs⟩

theorem inv_app {s Δ Γ f a T} (h : HasTyC s Δ Γ (.app f a) T) :
    ∃ P r A, HasTyC s Δ Γ f (.fn P r) ∧ HasTyC s Δ Γ a A ∧ ArgOk s P A ∧ Sub s r T := by
  generalize he : FExpr.app f a = e at h
  induction h with
  | unit => cases he
  | var => cases he
  | use => cases he
  | app hf ha hok _ _ => cases he; exact ⟨_, _, _, hf, ha, hok, sub_refl _ _⟩
  | withS => cases he
  | subsume _ hs _ ih =>
    obtain ⟨P, r, A, h1, h2, h3, h4⟩ := ih he
    exact ⟨P, r, A, h1, h2, h3, sub_trans h4 hs⟩

theorem inv_with {s Δ Γ c b T} (h : HasTyC s Δ Γ (.withS c b) T) :
    c ∉ snames Δ ∧ FTyWF Δ T ∧ ∃ T0, HasTyC s ((c, false) :: Δ) Γ b T0 ∧ Sub s T0 T := by
  generalize he : FExpr.withS c b = e at h
  induction h with
  | unit => cases he
  | var => cases he
  | use => cases he
  | app => cases he
  | withS hn hb hwf _ => cases he; exact ⟨hn, hwf, _, hb, sub_refl _ _⟩
  | subsume _ hs hwf ih =>
    obtain ⟨h0, _, T0, h2, h3⟩ := ih he
    exact ⟨h0, hwf, T0, h2, sub_trans h3 hs⟩

/-! ## Locality is preserved -/

theorem lookup_mem {Γ : List (String × FTy)} {x : String} {T : FTy}
    (h : Γ.lookup x = some T) : ∃ y, (y, T) ∈ Γ := by
  induction Γ with
  | nil => simp [List.lookup] at h
  | cons p Γ ih =>
    obtain ⟨y, t⟩ := p
    simp only [List.lookup] at h
    split at h
    · cases h; exact ⟨y, List.mem_cons_self ..⟩
    · obtain ⟨z, hz⟩ := ih h; exact ⟨z, List.mem_cons_of_mem _ hz⟩

theorem escape_free_contra {s Δ Γ e T} (h : HasTyC s Δ Γ e T)
    (hc : ∀ p ∈ Γ, FTyWF Δ p.2) : FTyWF Δ T := by
  revert hc
  induction h with
  | unit => intro _ c hc; simp [FTy.caps] at hc
  | var hl => intro hc; obtain ⟨y, hy⟩ := lookup_mem hl; exact hc _ hy
  | use hm =>
    intro _ c hc
    simp only [FTy.caps, List.mem_singleton] at hc
    subst hc
    exact List.mem_map.2 ⟨_, hm, rfl⟩
  | app _ _ _ ihf _ =>
    intro hc c hr
    exact ihf hc c (by simp [FTy.caps, hr])
  | withS _ _ hwf _ => intro _; exact hwf
  | subsume _ _ hwf _ => intro _; exact hwf

theorem with_result_clean_contra {s Δ Γ c b T} (h : HasTyC s Δ Γ (.withS c b) T) :
    c ∉ T.caps := by
  obtain ⟨hn, hwf, _⟩ := inv_with h
  exact fun hm => hn (hwf c hm)

theorem call_scope_not_in_result {s Δf x κ R body} (h : FnOkC s Δf x κ R body) :
    κ ∉ R.caps := by
  obtain ⟨hn, _, _, _, hR⟩ := h
  exact fun hm => hn (hR κ hm)

/-! ## Semantic soundness of the strict relation -/

theorem guard_of {P : FTy} {v : Val} {S : Prop} (h : S) : Guard P v S := by
  unfold Guard; split <;> first | trivial | exact h

theorem guard_cases {P : FTy} {v : Val} {S : Prop} (h : Guard P v S) :
    S ∨ (P = .thunk [] ∧ ∃ a, v = .thunk a) := by
  unfold Guard at h
  split at h
  · exact Or.inr ⟨rfl, _, rfl⟩
  · exact Or.inl h

theorem semP_mono {Q P : FTy} {v : Val} (hs : ∀ w, Sem Q w → Sem P w)
    (hok : Q = .thunk [] → P = .thunk []) (hv : SemP Q v) : SemP P v := by
  rcases guard_cases hv with h | ⟨hQ, a, rfl⟩
  · exact guard_of (hs v h)
  · have hP := hok hQ
    subst hP
    trivial

theorem sub_sound {S T : FTy} (h : Sub true S T) : ∀ v : Val, Sem S v → Sem T v := by
  induction h with
  | unit => intro v hv; exact hv
  | thunk hsub =>
    intro v hv
    cases v <;> simp only [Sem] at hv ⊢
    exact fun x hx => hsub (hv hx)
  | fn _ _ hok ihQP ihr =>
    intro v hv
    cases v with
    | fn g =>
      simp only [Sem] at hv ⊢
      intro p hp hq
      exact ihr _ (hv p hp (semP_mono ihQP (hok rfl) hq))
    | unit => exact hv.elim
    | thunk _ => exact hv.elim

/-- Parameter side: contravariance plus the exception is sound for a value in parameter position. -/
theorem sem_param_sound {Q P : FTy} (h : Sub true Q P) (hok : ParamOk true P Q) {v : Val}
    (hv : SemP Q v) : SemP P v :=
  semP_mono (sub_sound h) (hok rfl) hv

/-! ## The exception is necessary -/

theorem callscoped_exception_needed :
    HasTyC false [("c", false)] [("keep", .fn (.thunk ["c"]) (.thunk ["c"]))]
      (.withS "s" (.app (.var "keep") (.use "s"))) (.thunk ["c"]) ∧
    ¬ HasTyC true [("c", false)] [("keep", .fn (.thunk ["c"]) (.thunk ["c"]))]
      (.withS "s" (.app (.var "keep") (.use "s"))) (.thunk ["c"]) := by
  constructor
  · refine .withS (by simp [snames]) ?_ (by simp [FTyWF, FTy.caps, snames])
    refine .app (P := .thunk []) (A := .thunk ["s"]) ?_ (.use (by simp)) (Or.inl ⟨rfl, _, rfl⟩)
    refine .subsume (.var (x := "keep") (T := .fn (.thunk ["c"]) (.thunk ["c"])) (by simp [List.lookup])) ?_ (by simp [FTyWF, FTy.caps, snames])
    exact .fn (.thunk (by simp)) (.thunk (List.Subset.refl _)) (fun h => absurd h (by decide))
  · intro h
    obtain ⟨_, _, T0, hb, _⟩ := inv_with h
    obtain ⟨P, r, A, hf, ha, hok, _⟩ := inv_app hb
    obtain ⟨T1, hl, hsub⟩ := inv_var hf
    simp [List.lookup] at hl
    subst hl
    obtain ⟨_, hu⟩ := inv_use ha
    cases hsub with
    | fn hQP _ hp =>
      have hne : P ≠ .thunk [] := fun e => by
        have := hp rfl e
        cases this
      rcases hok with ⟨e, _⟩ | hs
      · exact hne e
      · have := sub_trans (sub_trans hu hs) hQP
        cases this with
        | thunk hh => exact absurd (hh (by simp : "s" ∈ ["s"])) (by simp)

/-- A function that returns its argument, sampled at `c` and at a with-local `s`. -/
def keepV : Val := .fn [(.thunk ["c"], .thunk ["c"]), (.thunk ["s"], .thunk ["s"])]

theorem callscoped_loose_unsound :
    Sub false (.fn (.thunk ["c"]) (.thunk ["c"])) (.fn (.thunk []) (.thunk ["c"])) ∧
    ¬ Sub true (.fn (.thunk ["c"]) (.thunk ["c"])) (.fn (.thunk []) (.thunk ["c"])) ∧
    Sem (.fn (.thunk ["c"]) (.thunk ["c"])) keepV ∧
    ¬ Sem (.fn (.thunk []) (.thunk ["c"])) keepV := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · exact .fn (.thunk (by simp)) (.thunk (List.Subset.refl _)) (fun h => absurd h (by decide))
  · intro h
    cases h with
    | fn _ _ hp => cases hp rfl rfl
  · intro p hp hg
    simp only [List.mem_cons, List.not_mem_nil, or_false] at hp
    rcases hp with rfl | rfl
    · exact List.Subset.refl _
    · exact absurd hg (by simp [Guard, Sem])
  · intro h
    have := h (.thunk ["s"], .thunk ["s"]) (by simp) trivial
    exact absurd (this (by simp : "s" ∈ ["s"])) (by simp)

theorem higher_order_flip :
    Sub true (.fn (.fn (.thunk ["c"]) .unit) .unit) (.fn (.fn (.thunk ["c", "d"]) .unit) .unit) ∧
    ¬ Sub true (.fn (.fn (.thunk ["c", "d"]) .unit) .unit) (.fn (.fn (.thunk ["c"]) .unit) .unit) := by
  constructor
  · exact .fn (.fn (.thunk (by simp)) .unit (fun _ h => by cases h)) .unit (fun _ h => by cases h)
  · intro h
    cases h with
    | fn h1 _ _ =>
      cases h1 with
      | fn h2 _ _ =>
        cases h2 with
        | thunk hs => exact absurd (hs (by simp : "d" ∈ ["c", "d"])) (by simp)

end Lumo.Modes
