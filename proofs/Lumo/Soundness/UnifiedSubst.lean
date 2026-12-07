import Lumo.Soundness.UnifiedTheorems
import Lumo.Soundness.UnifiedRuntime

/-! Scope substitution algebra for the unified calculus: composition of scope
substitutions on scopes and types, and well-formedness under substitution. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem Scope.subst_append (σ : Nat → Scope) (a b : Scope) :
    Scope.subst σ (a ++ b) = Scope.subst σ a ++ Scope.subst σ b := by
  simp [Scope.subst, List.flatMap_append]

theorem Scope.subst_cons (σ : Nat → Scope) (r : Resource) (s : Scope) :
    Scope.subst σ (r :: s) = Scope.subst σ [r] ++ Scope.subst σ s := by
  simp [Scope.subst]

theorem Scope.subst_call (σ : Nat → Scope) (k : Nat) : Scope.subst σ [.call k] = σ k := by
  simp [Scope.subst]

theorem Scope.subst_capability (σ : Nat → Scope) (c : CapRef) :
    Scope.subst σ [.capability c] = [.capability c] := by
  simp [Scope.subst]

theorem Scope.subst_abort (σ : Nat → Scope) (l : Nat) :
    Scope.subst σ [.abort l] = [.abort l] := by
  simp [Scope.subst]

theorem Scope.subst_subst (σ τ : Nat → Scope) (s : Scope) :
    Scope.subst τ (Scope.subst σ s) = Scope.subst (fun k => Scope.subst τ (σ k)) s := by
  simp only [Scope.subst, List.flatMap_assoc]
  congr 1
  funext r
  cases r <;> simp

theorem Scope.subst_id (s : Scope) : Scope.subst (fun k => [.call k]) s = s := by
  induction s with
  | nil => rfl
  | cons r s ih =>
    rw [Scope.subst_cons, ih]
    cases r <;> simp [Scope.subst_call, Scope.subst_capability, Scope.subst_abort]

theorem Scope.shift_eq (s : Scope) : Scope.shift s = Scope.subst (fun k => [.call (k + 1)]) s := by
  induction s with
  | nil => rfl
  | cons r s ih =>
    rw [Scope.subst_cons, ← ih]
    cases r <;> simp [Scope.shift, Resource.shift, Scope.subst_call, Scope.subst_capability,
      Scope.subst_abort]

theorem Scope.mem_subst {σ : Nat → Scope} {r : Resource} {s : Scope}
    (hr : r ∈ s) (hc : ∀ k, r ≠ .call k) : r ∈ Scope.subst σ s := by
  apply List.mem_flatMap.mpr
  refine ⟨r, hr, ?_⟩
  cases r with
  | call k => exact False.elim (hc k rfl)
  | capability c => simp
  | abort l => simp

theorem Scope.subst_mono {σ : Nat → Scope} {s t : Scope} (h : Included s t) :
    Included (Scope.subst σ s) (Scope.subst σ t) := by
  intro x hx
  obtain ⟨r, hr, hx⟩ := List.mem_flatMap.mp hx
  exact List.mem_flatMap.mpr ⟨r, h r hr, hx⟩

theorem Scope.labels_subst (σ : Nat → Scope) (s : Scope) :
    Included (Scope.labels s) (Scope.labels (Scope.subst σ s)) := by
  intro l hl
  obtain ⟨r, hr, hl⟩ := List.mem_flatMap.mp hl
  refine List.mem_flatMap.mpr ⟨r, Scope.mem_subst hr ?_, hl⟩
  intro k hk
  subst hk
  simp [Resource.labels] at hl

theorem Scope.labels_append (a b : Scope) :
    Scope.labels (a ++ b) = Scope.labels a ++ Scope.labels b := by
  simp [Scope.labels]

theorem upScopeSubst_shift (τ : Nat → Scope) (s : Scope) :
    Scope.subst (upScopeSubst τ) (Scope.shift s) = Scope.shift (Scope.subst τ s) := by
  rw [Scope.shift_eq, Scope.shift_eq, Scope.subst_subst, Scope.subst_subst]
  congr 1
  funext k
  simp [Scope.subst_call, upScopeSubst, Scope.shift_eq]

/-- Scope substitutions that compose `σ` then `τ`. -/
def ScopeSubst.comp (σ τ : Nat → Scope) : Nat → Scope := fun k => Scope.subst τ (σ k)

/- Shifting into a call then opening it with the caller's scope is the identity. -/
theorem openCall_shift_scope (s c : Scope) : Scope.subst (openCall c) (Scope.shift s) = s := by
  rw [Scope.shift_eq, Scope.subst_subst]
  conv => rhs; rw [← Scope.subst_id s]
  congr 1

theorem upScopeSubst_comp_shift (σ : Nat → Scope) :
    ScopeSubst.comp (fun k => [.call (k + 1)]) (upScopeSubst σ) =
      ScopeSubst.comp σ (fun k => [.call (k + 1)]) := by
  funext k
  simp only [ScopeSubst.comp, Scope.subst_call, upScopeSubst, Scope.shift_eq]

theorem Included.trans' {α : Type} {xs ys zs : List α} (h : Included xs ys) (h' : Included ys zs) :
    Included xs zs := fun _ hx => h' _ (h _ hx)

mutual
theorem VWF.scopeSubst (σ : Nat → Scope) : VWF s B t → VWF (Scope.subst σ s) B t
  | .tag => .tag
  | .tuple h => .tuple (VWFs.scopeSubst σ h)
  | .union a b => .union (VWF.scopeSubst σ a) (VWF.scopeSubst σ b)
  | .bot_v => .bot_v
  | .var h => .var h
  | .mu h => .mu (VWF.scopeSubst σ h)
  | .thunk h => .thunk (CWF.scopeSubst σ h)
  | .cap h => .cap (Scope.mem_subst h (by intro k hk; cases hk))
theorem VWFs.scopeSubst (σ : Nat → Scope) :
    VWFs s B ts → VWFs (Scope.subst σ s) B ts
  | .nil => .nil
  | .cons h hs => .cons (VWF.scopeSubst σ h) (VWFs.scopeSubst σ hs)
theorem CWF.scopeSubst (σ : Nat → Scope) : CWF s B r → CWF (Scope.subst σ s) B r
  | .ret h => .ret (VWF.scopeSubst σ h)
  | .fn he hv hc hr => .fn (fun c hc => Scope.mem_subst (he c hc) (by intro k hk; cases hk))
      (VWFs.scopeSubst σ hv) (CWFs.scopeSubst σ hc) (CWF.scopeSubst σ hr)
  | .bundle h hn => .bundle (TypeFieldsWF.scopeSubst σ h) hn
  | .handler h => .handler (VWF.scopeSubst σ h)
  | .bot_c => .bot_c
theorem CWFs.scopeSubst (σ : Nat → Scope) :
    CWFs s B rs → CWFs (Scope.subst σ s) B rs
  | .nil => .nil
  | .cons h hs => .cons (CWF.scopeSubst σ h) (CWFs.scopeSubst σ hs)
theorem TypeFieldsWF.scopeSubst (σ : Nat → Scope) :
    TypeFieldsWF s B fs → TypeFieldsWF (Scope.subst σ s) B fs
  | .nil => .nil
  | .cons h hs => .cons (CWF.scopeSubst σ h) (TypeFieldsWF.scopeSubst σ hs)
end

mutual
theorem VWF.mono (hi : Included s s') (hb : ∀ x ∈ B, x ∈ B') : VWF s B t → VWF s' B' t
  | .tag => .tag
  | .tuple h => .tuple (VWFs.mono hi hb h)
  | .union a b => .union (VWF.mono hi hb a) (VWF.mono hi hb b)
  | .bot_v => .bot_v
  | .var h => .var (hb _ h)
  | .mu h => .mu (VWF.mono hi (fun x hx => by
      rcases List.mem_cons.mp hx with rfl | hx
      · exact List.mem_cons_self
      · exact List.mem_cons_of_mem _ (hb x hx)) h)
  | .thunk h => .thunk (CWF.mono hi hb h)
  | .cap h => .cap (hi _ h)
theorem VWFs.mono (hi : Included s s') (hb : ∀ x ∈ B, x ∈ B') : VWFs s B ts → VWFs s' B' ts
  | .nil => .nil
  | .cons h hs => .cons (VWF.mono hi hb h) (VWFs.mono hi hb hs)
theorem CWF.mono (hi : Included s s') (hb : ∀ x ∈ B, x ∈ B') : CWF s B r → CWF s' B' r
  | .ret h => .ret (VWF.mono hi hb h)
  | .fn he hv hc hr => .fn (fun c hc => hi _ (he c hc)) (VWFs.mono hi hb hv)
      (CWFs.mono hi hb hc) (CWF.mono hi hb hr)
  | .bundle h hn => .bundle (TypeFieldsWF.mono hi hb h) hn
  | .handler h => .handler (VWF.mono hi hb h)
  | .bot_c => .bot_c
theorem CWFs.mono (hi : Included s s') (hb : ∀ x ∈ B, x ∈ B') : CWFs s B rs → CWFs s' B' rs
  | .nil => .nil
  | .cons h hs => .cons (CWF.mono hi hb h) (CWFs.mono hi hb hs)
theorem TypeFieldsWF.mono (hi : Included s s') (hb : ∀ x ∈ B, x ∈ B') :
    TypeFieldsWF s B fs → TypeFieldsWF s' B' fs
  | .nil => .nil
  | .cons h hs => .cons (CWF.mono hi hb h) (TypeFieldsWF.mono hi hb hs)
end

def CallFree (s : Scope) : Prop := ∀ k, Resource.call k ∉ s

theorem Scope.subst_callFree (σ : Nat → Scope) {s : Scope} (hs : CallFree s) :
    Scope.subst σ s = s := by
  induction s with
  | nil => rfl
  | cons r s ih =>
    rw [Scope.subst_cons, ih (fun k hk => hs k (List.mem_cons_of_mem _ hk))]
    cases r with
    | call k => exact False.elim (hs k List.mem_cons_self)
    | capability c => simp [Scope.subst_capability]
    | abort l => simp [Scope.subst_abort]

end Lumo.Soundness.Unified
