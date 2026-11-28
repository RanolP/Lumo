/-! Staticity axis: a minimal two-stage calculus in the style of 2LTT.

Modes are `static` (computed at compile time) and `dynamic`; static ≤ dynamic. A static value reaches a
dynamic term only through `lift`. Evaluation is a fuel-indexed evaluator (`eval n`), total by construction;
theorems quantify over every fuel n. -/
namespace Lumo.Modes

inductive Stage where
  | static
  | dynamic
  deriving DecidableEq

/-- Sub-moding: a static value may be used where dynamic is expected. -/
def Stage.le : Stage → Stage → Prop
  | .static, _ => True
  | .dynamic, b => b = .dynamic

theorem Stage.le_refl (a : Stage) : a.le a := by cases a <;> simp [Stage.le]
theorem Stage.le_trans {a b c : Stage} (h1 : a.le b) (h2 : b.le c) : a.le c := by
  cases a <;> cases b <;> cases c <;> simp_all [Stage.le]
theorem Stage.le_antisymm {a b : Stage} (h1 : a.le b) (h2 : b.le a) : a = b := by
  cases a <;> cases b <;> simp_all [Stage.le]
theorem Stage.static_le (b : Stage) : Stage.le .static b := trivial
theorem Stage.le_dynamic (a : Stage) : a.le .dynamic := by cases a <;> simp [Stage.le]
theorem Stage.dynamic_le {b : Stage} (h : Stage.le .dynamic b) : b = .dynamic := h
theorem Stage.le_static {a : Stage} (h : a.le .static) : a = .static := by
  cases a <;> simp_all [Stage.le]

inductive STy where
  | nat
  | bool
  | arr (A B : STy)

/-- De Bruijn terms. `lam A b` binds a variable of mode equal to the lambda's own mode. -/
inductive STm where
  | var (i : Nat)
  | nat (n : Nat)
  | tt
  | ff
  | add (a b : STm)
  | ite (c t e : STm)
  | lam (A : STy) (b : STm)
  | app (f a : STm)
  | lift (e : STm)

inductive SVal where
  | nat (n : Nat)
  | bool (b : Bool)
  | clo (b : STm) (ρ : List SVal)

abbrev SCtx := List (STy × Stage)

/-- `HasTyS Γ e A μ`: e has type A at mode μ; Γ gives each variable a type and a mode. -/
inductive HasTyS : SCtx → STm → STy → Stage → Prop where
  | var : Γ[i]? = some (A, μ) → HasTyS Γ (.var i) A μ
  | nat : HasTyS Γ (.nat k) .nat μ
  | tt : HasTyS Γ .tt .bool μ
  | ff : HasTyS Γ .ff .bool μ
  | add : HasTyS Γ a .nat μ → HasTyS Γ b .nat μ → HasTyS Γ (.add a b) .nat μ
  /-- A scrutinee of mode μc forces the result mode to be at least μc: a dynamic scrutinee gives a dynamic result. -/
  | ite : HasTyS Γ c .bool μc → μc.le μ → HasTyS Γ t A μ → HasTyS Γ e A μ → HasTyS Γ (.ite c t e) A μ
  | lam : HasTyS ((A, μ) :: Γ) b B μ → HasTyS Γ (.lam A b) (.arr A B) μ
  | app : HasTyS Γ f (.arr A B) μ → HasTyS Γ a A μ → HasTyS Γ (.app f a) B μ
  | lift : HasTyS Γ e A .static → HasTyS Γ (.lift e) A .dynamic

/-- Fuel-indexed big-step evaluator: `none` means out of fuel or stuck. -/
def eval : Nat → List SVal → STm → Option SVal
  | 0, _, _ => none
  | _ + 1, ρ, .var i => ρ[i]?
  | _ + 1, _, .nat k => some (.nat k)
  | _ + 1, _, .tt => some (.bool true)
  | _ + 1, _, .ff => some (.bool false)
  | n + 1, ρ, .add a b =>
    match eval n ρ a, eval n ρ b with
    | some (.nat x), some (.nat y) => some (.nat (x + y))
    | _, _ => none
  | n + 1, ρ, .ite c t e =>
    match eval n ρ c with
    | some (.bool true) => eval n ρ t
    | some (.bool false) => eval n ρ e
    | _ => none
  | _ + 1, ρ, .lam _ b => some (.clo b ρ)
  | n + 1, ρ, .app f a =>
    match eval n ρ f, eval n ρ a with
    | some (.clo b ρ'), some v => eval n (v :: ρ') b
    | _, _ => none
  | n + 1, ρ, .lift e => eval n ρ e

/-- Free occurrence of variable i (de Bruijn). -/
def Mentions : STm → Nat → Prop
  | .var j, i => j = i
  | .nat _, _ => False
  | .tt, _ => False
  | .ff, _ => False
  | .add a b, i => Mentions a i ∨ Mentions b i
  | .ite c t e, i => Mentions c i ∨ Mentions t i ∨ Mentions e i
  | .lam _ b, i => Mentions b (i + 1)
  | .app f a, i => Mentions f i ∨ Mentions a i
  | .lift e, i => Mentions e i

/-- A static-mode term mentions only static variables. -/
theorem static_mentions_static {Γ e A μ} (h : HasTyS Γ e A μ) :
    μ = .static → ∀ i, Mentions e i → ∃ B, Γ[i]? = some (B, .static) := by
  induction h with
  | var hl => intro hμ i hm; subst hμ; simp only [Mentions] at hm; subst hm; exact ⟨_, hl⟩
  | nat => intro _ i hm; simp [Mentions] at hm
  | tt => intro _ i hm; simp [Mentions] at hm
  | ff => intro _ i hm; simp [Mentions] at hm
  | add _ _ ih1 ih2 =>
    intro hμ i hm
    rcases hm with hm | hm
    · exact ih1 hμ i hm
    · exact ih2 hμ i hm
  | ite _ hle _ _ ih1 ih2 ih3 =>
    intro hμ i hm
    rcases hm with hm | hm | hm
    · exact ih1 (Stage.le_static (hμ ▸ hle)) i hm
    · exact ih2 hμ i hm
    · exact ih3 hμ i hm
  | lam _ ih =>
    intro hμ i hm
    have := ih hμ (i + 1) hm
    simpa using this
  | app _ _ ih1 ih2 =>
    intro hμ i hm
    rcases hm with hm | hm
    · exact ih1 hμ i hm
    · exact ih2 hμ i hm
  | lift _ _ => intro hμ; cases hμ

/-- A term that mentions a dynamic variable has dynamic mode. -/
theorem dynamic_var_dynamic {Γ e A μ B i} (h : HasTyS Γ e A μ) (hm : Mentions e i)
    (hv : Γ[i]? = some (B, .dynamic)) : μ = .dynamic := by
  cases μ
  · obtain ⟨C, hC⟩ := static_mentions_static h rfl i hm
    rw [hv] at hC
    simp at hC
  · rfl

/-- An if on a scrutinee that mentions a dynamic variable has a dynamic result. -/
theorem ite_dynamic_scrutinee {Γ c t e A μ B i} (h : HasTyS Γ (.ite c t e) A μ)
    (hm : Mentions c i) (hv : Γ[i]? = some (B, .dynamic)) : μ = .dynamic := by
  cases h with
  | ite hc hle _ _ =>
    have := dynamic_var_dynamic hc hm hv
    subst this
    exact Stage.dynamic_le hle

/-- Logical relation on values by type: equal at base types, related behaviour at function types. -/
def VR : STy → SVal → SVal → Prop
  | .nat, .nat a, .nat b => a = b
  | .bool, .bool a, .bool b => a = b
  | .arr A B, .clo b1 ρ1, .clo b2 ρ2 =>
      ∀ v1 v2, VR A v1 v2 → ∀ n,
        match eval n (v1 :: ρ1) b1, eval n (v2 :: ρ2) b2 with
        | none, none => True
        | some r1, some r2 => VR B r1 r2
        | _, _ => False
  | _, _, _ => False

def ROpt (T : STy) : Option SVal → Option SVal → Prop
  | none, none => True
  | some a, some b => VR T a b
  | _, _ => False

/-- Two environments agree on every static variable of Γ. -/
def AgreeS (Γ : SCtx) (ρ1 ρ2 : List SVal) : Prop :=
  ∀ (i : Nat) (A : STy), Γ[i]? = some (A, Stage.static) → ∃ v1 v2, ρ1[i]? = some v1 ∧ ρ2[i]? = some v2 ∧ VR A v1 v2

theorem VR_nat {v1 v2 : SVal} (h : VR .nat v1 v2) : ∃ k, v1 = .nat k ∧ v2 = .nat k := by
  cases v1 <;> cases v2 <;> simp [VR] at h ⊢; first | exact h | exact h.symm
theorem VR_bool {v1 v2 : SVal} (h : VR .bool v1 v2) : ∃ k, v1 = .bool k ∧ v2 = .bool k := by
  cases v1 <;> cases v2 <;> simp [VR] at h ⊢; first | exact h | exact h.symm
theorem VR_arr {A B} {v1 v2 : SVal} (h : VR (.arr A B) v1 v2) :
    ∃ b1 ρ1 b2 ρ2, v1 = .clo b1 ρ1 ∧ v2 = .clo b2 ρ2 ∧
      ∀ w1 w2, VR A w1 w2 → ∀ n, ROpt B (eval n (w1 :: ρ1) b1) (eval n (w2 :: ρ2) b2) := by
  cases v1 <;> cases v2 <;> simp only [VR] at h
  case clo.clo b1 ρ1 b2 ρ2 =>
    refine ⟨b1, ρ1, b2, ρ2, rfl, rfl, fun w1 w2 hw n => ?_⟩
    have := h w1 w2 hw n
    unfold ROpt
    split <;> simp_all
  all_goals contradiction

theorem ROpt_cases {T o1 o2} (h : ROpt T o1 o2) :
    (o1 = none ∧ o2 = none) ∨ ∃ v1 v2, o1 = some v1 ∧ o2 = some v2 ∧ VR T v1 v2 := by
  cases o1 <;> cases o2 <;> simp_all [ROpt]

/-- The fundamental lemma: a static-mode term behaves the same under environments that agree on static variables. -/
theorem fundamental {Γ e A μ} (h : HasTyS Γ e A μ) :
    μ = .static → ∀ ρ1 ρ2, AgreeS Γ ρ1 ρ2 → ∀ n, ROpt A (eval n ρ1 e) (eval n ρ2 e) := by
  induction h with
  | var hl =>
    intro hμ ρ1 ρ2 hag n
    subst hμ
    obtain ⟨v1, v2, h1, h2, hv⟩ := hag _ _ hl
    cases n with
    | zero => simp [eval, ROpt]
    | succ n => simp [eval, h1, h2, ROpt, hv]
  | nat =>
    intro _ ρ1 ρ2 _ n
    cases n <;> simp [eval, ROpt, VR]
  | tt =>
    intro _ ρ1 ρ2 _ n
    cases n <;> simp [eval, ROpt, VR]
  | ff =>
    intro _ ρ1 ρ2 _ n
    cases n <;> simp [eval, ROpt, VR]
  | add _ _ ih1 ih2 =>
    intro hμ ρ1 ρ2 hag n
    cases n with
    | zero => simp [eval, ROpt]
    | succ n =>
      have ha := ih1 hμ ρ1 ρ2 hag n
      have hb := ih2 hμ ρ1 ρ2 hag n
      simp only [eval]
      rcases ROpt_cases ha with ⟨e1, e2⟩ | ⟨v1, v2, e1, e2, hv⟩
      · simp [e1, e2, ROpt]
      · rcases ROpt_cases hb with ⟨f1, f2⟩ | ⟨w1, w2, f1, f2, hw⟩
        · simp [e1, e2, f1, f2, ROpt]
        · obtain ⟨k, rfl, rfl⟩ := VR_nat hv
          obtain ⟨l, rfl, rfl⟩ := VR_nat hw
          simp [e1, e2, f1, f2, ROpt, VR]
  | ite _ hle _ _ ih1 ih2 ih3 =>
    intro hμ ρ1 ρ2 hag n
    cases n with
    | zero => simp [eval, ROpt]
    | succ n =>
      have hc := ih1 (Stage.le_static (hμ ▸ hle)) ρ1 ρ2 hag n
      simp only [eval]
      rcases ROpt_cases hc with ⟨e1, e2⟩ | ⟨v1, v2, e1, e2, hv⟩
      · simp [e1, e2, ROpt]
      · obtain ⟨k, rfl, rfl⟩ := VR_bool hv
        cases k
        · simp only [e1, e2]; exact ih3 hμ ρ1 ρ2 hag n
        · simp only [e1, e2]; exact ih2 hμ ρ1 ρ2 hag n
  | lam _ ih =>
    intro hμ ρ1 ρ2 hag n
    subst hμ
    cases n with
    | zero => simp [eval, ROpt]
    | succ n =>
      simp only [eval, ROpt]
      intro v1 v2 hv n'
      refine ih rfl (v1 :: ρ1) (v2 :: ρ2) ?_ n'
      intro i A hi
      cases i with
      | zero =>
        simp at hi
        obtain ⟨rfl, _⟩ := hi
        exact ⟨v1, v2, rfl, rfl, hv⟩
      | succ i =>
        simp at hi ⊢
        obtain ⟨a, b, h1, h2, hh⟩ := hag i A hi
        exact ⟨a, h1, b, h2, hh⟩
  | app _ _ ih1 ih2 =>
    intro hμ ρ1 ρ2 hag n
    cases n with
    | zero => simp [eval, ROpt]
    | succ n =>
      have hf := ih1 hμ ρ1 ρ2 hag n
      have ha := ih2 hμ ρ1 ρ2 hag n
      simp only [eval]
      rcases ROpt_cases hf with ⟨e1, e2⟩ | ⟨v1, v2, e1, e2, hv⟩
      · simp [e1, e2, ROpt]
      · obtain ⟨b1, r1, b2, r2, rfl, rfl, hcl⟩ := VR_arr hv
        rcases ROpt_cases ha with ⟨f1, f2⟩ | ⟨w1, w2, f1, f2, hw⟩
        · simp [e1, e2, f1, f2, ROpt]
        · simp only [e1, e2, f1, f2]
          exact hcl w1 w2 hw n
  | lift _ _ => intro hμ; cases hμ

theorem ROpt_base_eq {T o1 o2} (hb : T = .nat ∨ T = .bool) (h : ROpt T o1 o2) : o1 = o2 := by
  rcases ROpt_cases h with ⟨e1, e2⟩ | ⟨v1, v2, e1, e2, hv⟩
  · rw [e1, e2]
  · rcases hb with rfl | rfl
    · obtain ⟨k, rfl, rfl⟩ := VR_nat hv; rw [e1, e2]
    · obtain ⟨k, rfl, rfl⟩ := VR_bool hv; rw [e1, e2]

/-- Noninterference (relational form): static-mode results are related under environments that agree on static variables. -/
theorem noninterference_rel {Γ e A} (h : HasTyS Γ e A .static) {ρ1 ρ2} (hag : AgreeS Γ ρ1 ρ2) :
    ∀ n, ROpt A (eval n ρ1 e) (eval n ρ2 e) :=
  fun n => fundamental h rfl ρ1 ρ2 hag n

/-- Literal value of a base type. -/
def Lit : STy → SVal → Prop
  | .nat, .nat _ => True
  | .bool, .bool _ => True
  | _, _ => False

/-- Environments hold the same literal in every static variable. -/
def AgreeEq (Γ : SCtx) (ρ1 ρ2 : List SVal) : Prop :=
  ∀ (i : Nat) (A : STy), Γ[i]? = some (A, Stage.static) → ∃ v, ρ1[i]? = some v ∧ ρ2[i]? = some v ∧ Lit A v

theorem AgreeS_of_AgreeEq {Γ ρ1 ρ2} (h : AgreeEq Γ ρ1 ρ2) : AgreeS Γ ρ1 ρ2 := by
  intro i A hi
  obtain ⟨v, h1, h2, hl⟩ := h i A hi
  refine ⟨v, v, h1, h2, ?_⟩
  cases A <;> cases v <;> simp_all [Lit, VR]

/-- Noninterference: a static base-type term evaluates to the same result (same fuel, same Option value)
under any two environments that hold the same literals in the static variables. -/
theorem noninterference {Γ e A} (h : HasTyS Γ e A .static) (hb : A = .nat ∨ A = .bool)
    {ρ1 ρ2} (hag : AgreeEq Γ ρ1 ρ2) : ∀ n, eval n ρ1 e = eval n ρ2 e :=
  fun n => ROpt_base_eq hb (noninterference_rel h (AgreeS_of_AgreeEq hag) n)

/-- lift does not change evaluation: stages are erased at run time. -/
theorem eval_lift (n : Nat) (ρ : List SVal) (e : STm) : eval (n + 1) ρ (.lift e) = eval n ρ e := rfl

end Lumo.Modes
