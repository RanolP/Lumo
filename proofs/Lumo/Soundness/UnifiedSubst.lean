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

theorem typeFields_scopeSubst_fst (σ : Nat → Scope) (fs : List (String × CTy)) :
    (TypeFields.scopeSubst σ fs).map Prod.fst = fs.map Prod.fst := by
  induction fs with
  | nil => rfl
  | cons f fs ih => obtain ⟨t, r⟩ := f; simp [TypeFields.scopeSubst, ih]

mutual
theorem VTy.scopeSubst_scopeSubst (σ τ : Nat → Scope) : ∀ t : VTy,
    (t.scopeSubst σ).scopeSubst τ = t.scopeSubst (ScopeSubst.comp σ τ)
  | .tag _ | .never | .var _ | .cap _ => rfl
  | .tuple ts => by simp only [VTy.scopeSubst, VTys.scopeSubst_scopeSubst σ τ ts]
  | .union a b => by
    simp only [VTy.scopeSubst, VTy.scopeSubst_scopeSubst σ τ a, VTy.scopeSubst_scopeSubst σ τ b]
  | .mu x t => by simp only [VTy.scopeSubst, VTy.scopeSubst_scopeSubst σ τ t]
  | .thunk s r => by
    simp only [VTy.scopeSubst, CTy.scopeSubst_scopeSubst σ τ r, Scope.subst_subst]; rfl
theorem VTys.scopeSubst_scopeSubst (σ τ : Nat → Scope) : ∀ ts : List VTy,
    VTys.scopeSubst τ (VTys.scopeSubst σ ts) = VTys.scopeSubst (ScopeSubst.comp σ τ) ts
  | [] => rfl
  | t :: ts => by
    simp only [VTys.scopeSubst, VTy.scopeSubst_scopeSubst σ τ t, VTys.scopeSubst_scopeSubst σ τ ts]
theorem CTy.scopeSubst_scopeSubst (σ τ : Nat → Scope) : ∀ r : CTy,
    (r.scopeSubst σ).scopeSubst τ = r.scopeSubst (ScopeSubst.comp σ τ)
  | .ret t => by simp only [CTy.scopeSubst, VTy.scopeSubst_scopeSubst σ τ t]
  | .fn fs vs cs r => by
    simp only [CTy.scopeSubst, VTys.scopeSubst_scopeSubst σ τ vs,
      CTys.scopeSubst_scopeSubst σ τ cs, CTy.scopeSubst_scopeSubst σ τ r]
  | .bundle fs => by simp only [CTy.scopeSubst, TypeFields.scopeSubst_scopeSubst σ τ fs]
  | .handler r caps => by simp only [CTy.scopeSubst, VTy.scopeSubst_scopeSubst σ τ r]
theorem CTys.scopeSubst_scopeSubst (σ τ : Nat → Scope) : ∀ rs : List CTy,
    CTys.scopeSubst τ (CTys.scopeSubst σ rs) = CTys.scopeSubst (ScopeSubst.comp σ τ) rs
  | [] => rfl
  | r :: rs => by
    simp only [CTys.scopeSubst, CTy.scopeSubst_scopeSubst σ τ r, CTys.scopeSubst_scopeSubst σ τ rs]
theorem TypeFields.scopeSubst_scopeSubst (σ τ : Nat → Scope) : ∀ fs : List (String × CTy),
    TypeFields.scopeSubst τ (TypeFields.scopeSubst σ fs) =
      TypeFields.scopeSubst (ScopeSubst.comp σ τ) fs
  | [] => rfl
  | (t, r) :: fs => by
    simp only [TypeFields.scopeSubst, CTy.scopeSubst_scopeSubst σ τ r,
      TypeFields.scopeSubst_scopeSubst σ τ fs]
end

abbrev idScope : Nat → Scope := fun k => [.call k]

mutual
theorem VTy.scopeSubst_id : ∀ t : VTy, t.scopeSubst idScope = t
  | .tag _ | .never | .var _ | .cap _ => rfl
  | .tuple ts => by simp only [VTy.scopeSubst, VTys.scopeSubst_id ts]
  | .union a b => by simp only [VTy.scopeSubst, VTy.scopeSubst_id a, VTy.scopeSubst_id b]
  | .mu x t => by simp only [VTy.scopeSubst, VTy.scopeSubst_id t]
  | .thunk s r => by simp only [VTy.scopeSubst, CTy.scopeSubst_id r, Scope.subst_id]
theorem VTys.scopeSubst_id : ∀ ts : List VTy, VTys.scopeSubst idScope ts = ts
  | [] => rfl
  | t :: ts => by simp only [VTys.scopeSubst, VTy.scopeSubst_id t, VTys.scopeSubst_id ts]
theorem CTy.scopeSubst_id : ∀ r : CTy, r.scopeSubst idScope = r
  | .ret t => by simp only [CTy.scopeSubst, VTy.scopeSubst_id t]
  | .fn fs vs cs r => by
    simp only [CTy.scopeSubst, VTys.scopeSubst_id vs, CTys.scopeSubst_id cs, CTy.scopeSubst_id r]
  | .bundle fs => by simp only [CTy.scopeSubst, TypeFields.scopeSubst_id fs]
  | .handler r caps => by simp only [CTy.scopeSubst, VTy.scopeSubst_id r]
theorem CTys.scopeSubst_id : ∀ rs : List CTy, CTys.scopeSubst idScope rs = rs
  | [] => rfl
  | r :: rs => by simp only [CTys.scopeSubst, CTy.scopeSubst_id r, CTys.scopeSubst_id rs]
theorem TypeFields.scopeSubst_id : ∀ fs : List (String × CTy), TypeFields.scopeSubst idScope fs = fs
  | [] => rfl
  | (t, r) :: fs => by simp only [TypeFields.scopeSubst, CTy.scopeSubst_id r, TypeFields.scopeSubst_id fs]
end

theorem shift_eq_scopeSubst (t : VTy) : t.shift = t.scopeSubst fun k => [.call (k + 1)] := rfl

/- Shifting into a call then opening it with the caller's scope is the identity. -/
theorem openCall_shift_vty (s : Scope) (t : VTy) : t.shift.scopeSubst (openCall s) = t := by
  rw [VTy.shift, VTy.scopeSubst_scopeSubst]
  conv => rhs; rw [← VTy.scopeSubst_id t]
  congr 1

theorem openCall_shift_cty (s : Scope) (r : CTy) : r.shift.scopeSubst (openCall s) = r := by
  rw [CTy.shift, CTy.scopeSubst_scopeSubst]
  conv => rhs; rw [← CTy.scopeSubst_id r]
  congr 1

theorem openCall_shift_scope (s c : Scope) : Scope.subst (openCall c) (Scope.shift s) = s := by
  rw [Scope.shift_eq, Scope.subst_subst]
  conv => rhs; rw [← Scope.subst_id s]
  congr 1

theorem upScopeSubst_comp_shift (σ : Nat → Scope) :
    ScopeSubst.comp (fun k => [.call (k + 1)]) (upScopeSubst σ) =
      ScopeSubst.comp σ (fun k => [.call (k + 1)]) := by
  funext k
  simp only [ScopeSubst.comp, Scope.subst_call, upScopeSubst, Scope.shift_eq]

theorem shift_upScopeSubst_vty (σ : Nat → Scope) (t : VTy) :
    t.shift.scopeSubst (upScopeSubst σ) = (t.scopeSubst σ).shift := by
  simp only [VTy.shift, VTy.scopeSubst_scopeSubst, upScopeSubst_comp_shift]

theorem shift_upScopeSubst_cty (σ : Nat → Scope) (r : CTy) :
    r.shift.scopeSubst (upScopeSubst σ) = (r.scopeSubst σ).shift := by
  simp only [CTy.shift, CTy.scopeSubst_scopeSubst, upScopeSubst_comp_shift]

theorem Included.trans' {α : Type} {xs ys zs : List α} (h : Included xs ys) (h' : Included ys zs) :
    Included xs zs := fun _ hx => h' _ (h _ hx)

mutual
theorem VWF.scopeSubst (σ : Nat → Scope) : VWF s B t → VWF (Scope.subst σ s) B (t.scopeSubst σ)
  | .tag => .tag
  | .tuple h => .tuple (VWFs.scopeSubst σ h)
  | .union a b => .union (VWF.scopeSubst σ a) (VWF.scopeSubst σ b)
  | .never => .never
  | .var h => .var h
  | .mu h => .mu (VWF.scopeSubst σ h)
  | .thunk hi h => .thunk (Scope.subst_mono hi) (CWF.scopeSubst σ h)
  | .cap h => .cap (Scope.mem_subst h (by intro k hk; cases hk))
theorem VWFs.scopeSubst (σ : Nat → Scope) :
    VWFs s B ts → VWFs (Scope.subst σ s) B (VTys.scopeSubst σ ts)
  | .nil => .nil
  | .cons h hs => .cons (VWF.scopeSubst σ h) (VWFs.scopeSubst σ hs)
theorem CWF.scopeSubst (σ : Nat → Scope) : CWF s B r → CWF (Scope.subst σ s) B (r.scopeSubst σ)
  | .ret h => .ret (VWF.scopeSubst σ h)
  | .fn he hv hc hr => .fn (fun c hc => Scope.mem_subst (he c hc) (by intro k hk; cases hk))
      (VWFs.scopeSubst σ hv) (CWFs.scopeSubst σ hc) (CWF.scopeSubst σ hr)
  | .bundle h hn => .bundle (TypeFieldsWF.scopeSubst σ h)
      (by rw [typeFields_scopeSubst_fst]; exact hn)
  | .handler h => .handler (VWF.scopeSubst σ h)
theorem CWFs.scopeSubst (σ : Nat → Scope) :
    CWFs s B rs → CWFs (Scope.subst σ s) B (CTys.scopeSubst σ rs)
  | .nil => .nil
  | .cons h hs => .cons (CWF.scopeSubst σ h) (CWFs.scopeSubst σ hs)
theorem TypeFieldsWF.scopeSubst (σ : Nat → Scope) :
    TypeFieldsWF s B fs → TypeFieldsWF (Scope.subst σ s) B (TypeFields.scopeSubst σ fs)
  | .nil => .nil
  | .cons h hs => .cons (CWF.scopeSubst σ h) (TypeFieldsWF.scopeSubst σ hs)
end

mutual
theorem VWF.mono (hi : Included s s') (hb : ∀ x ∈ B, x ∈ B') : VWF s B t → VWF s' B' t
  | .tag => .tag
  | .tuple h => .tuple (VWFs.mono hi hb h)
  | .union a b => .union (VWF.mono hi hb a) (VWF.mono hi hb b)
  | .never => .never
  | .var h => .var (hb _ h)
  | .mu h => .mu (VWF.mono hi (fun x hx => by
      rcases List.mem_cons.mp hx with rfl | hx
      · exact List.mem_cons_self
      · exact List.mem_cons_of_mem _ (hb x hx)) h)
  | .thunk hc h => .thunk (Included.trans' hc hi) (CWF.mono (fun _ h => h) hb h)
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

/- Types formed in a call-free scope have no call resource to substitute. -/
mutual
theorem VWF.scopeSubst_fixed (σ : Nat → Scope) (hs : CallFree s) :
    VWF s B t → t.scopeSubst σ = t
  | .tag => rfl
  | .tuple h => by simp only [VTy.scopeSubst, VWFs.scopeSubst_fixed σ hs h]
  | .union a b => by simp only [VTy.scopeSubst, VWF.scopeSubst_fixed σ hs a, VWF.scopeSubst_fixed σ hs b]
  | .never => rfl
  | .var _ => rfl
  | .mu h => by simp only [VTy.scopeSubst, VWF.scopeSubst_fixed σ hs h]
  | @VWF.thunk captures _ _ _ hc h => by
    have hcf : CallFree captures := fun k hk => hs k (hc _ hk)
    have := Scope.subst_callFree σ hcf
    simp only [VTy.scopeSubst, CWF.scopeSubst_fixed σ hcf h, this]
  | .cap _ => rfl
theorem VWFs.scopeSubst_fixed (σ : Nat → Scope) (hs : CallFree s) :
    VWFs s B ts → VTys.scopeSubst σ ts = ts
  | .nil => rfl
  | .cons h hs' => by simp only [VTys.scopeSubst, VWF.scopeSubst_fixed σ hs h, VWFs.scopeSubst_fixed σ hs hs']
theorem CWF.scopeSubst_fixed (σ : Nat → Scope) (hs : CallFree s) :
    CWF s B r → r.scopeSubst σ = r
  | .ret h => by simp only [CTy.scopeSubst, VWF.scopeSubst_fixed σ hs h]
  | .fn _ hv hc hr => by
    simp only [CTy.scopeSubst, VWFs.scopeSubst_fixed σ hs hv, CWFs.scopeSubst_fixed σ hs hc,
      CWF.scopeSubst_fixed σ hs hr]
  | .bundle h _ => by simp only [CTy.scopeSubst, TypeFieldsWF.scopeSubst_fixed σ hs h]
  | .handler h => by simp only [CTy.scopeSubst, VWF.scopeSubst_fixed σ hs h]
theorem CWFs.scopeSubst_fixed (σ : Nat → Scope) (hs : CallFree s) :
    CWFs s B rs → CTys.scopeSubst σ rs = rs
  | .nil => rfl
  | .cons h hs' => by simp only [CTys.scopeSubst, CWF.scopeSubst_fixed σ hs h, CWFs.scopeSubst_fixed σ hs hs']
theorem TypeFieldsWF.scopeSubst_fixed (σ : Nat → Scope) (hs : CallFree s) :
    TypeFieldsWF s B fs → TypeFields.scopeSubst σ fs = fs
  | .nil => rfl
  | .cons h hs' => by
    simp only [TypeFields.scopeSubst, CWF.scopeSubst_fixed σ hs h, TypeFieldsWF.scopeSubst_fixed σ hs hs']
end

end Lumo.Soundness.Unified
