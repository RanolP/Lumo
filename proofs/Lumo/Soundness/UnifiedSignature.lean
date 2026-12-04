import Lumo.Soundness.UnifiedRemapTyping

set_option linter.unusedSimpArgs false

/-! Declared function types are formed over their capability parameters. From this,
top-level types are call-free and follow both label swaps and specialization. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

def FunctionSig.base (fn : FunctionSig) : CTy := .fn fn.effects fn.values fn.computations fn.result

def SigFormed (sig : Signature) : Prop :=
  ∀ fn ∈ sig.functions, CWF (refScope (parameterRefs fn.capabilities)) [] fn.base

section
variable (g₁ g₂ : CapRef → CapRef) (f₁ f₂ : Nat → Nat)
mutual
theorem VWF.remap_congr : VWF s B t → (∀ r ∈ s, Resource.remap g₁ f₁ r = Resource.remap g₂ f₂ r) →
    t.remap g₁ f₁ = t.remap g₂ f₂
  | .tag, _ | .never, _ | .var _, _ => rfl
  | .tuple h, hs => by simp only [VTy.remap, VWFs.remap_congr h hs]
  | .union ha hb, hs => by simp only [VTy.remap, VWF.remap_congr ha hs, VWF.remap_congr hb hs]
  | .mu h, hs => by simp only [VTy.remap, VWF.remap_congr h hs]
  | .thunk hi hr, hs => by
    simp only [VTy.remap, CWF.remap_congr hr (fun r h => hs r (hi r h))]
    congr 1
    exact List.map_congr_left fun r hr => hs r (hi r hr)
  | .cap hm, hs => by
    have := hs _ hm
    simp only [Resource.remap, Resource.capability.injEq] at this
    simp only [VTy.remap, this]
theorem VWFs.remap_congr : VWFs s B ts → (∀ r ∈ s, Resource.remap g₁ f₁ r = Resource.remap g₂ f₂ r) →
    VTys.remap g₁ f₁ ts = VTys.remap g₂ f₂ ts
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [VTys.remap, VWF.remap_congr h hr, VWFs.remap_congr hs hr]
theorem CWF.remap_congr : CWF s B r → (∀ r ∈ s, Resource.remap g₁ f₁ r = Resource.remap g₂ f₂ r) →
    r.remap g₁ f₁ = r.remap g₂ f₂
  | .ret h, hs => by simp only [CTy.remap, VWF.remap_congr h hs]
  | .fn he hv hc hr, hs => by
    simp only [CTy.remap, VWFs.remap_congr hv hs, CWFs.remap_congr hc hs, CWF.remap_congr hr hs]
    congr 1
    refine List.map_congr_left fun c hc => ?_
    have := hs _ (he c hc)
    simpa only [Resource.remap, Resource.capability.injEq] using this
  | .bundle h _, hs => by simp only [CTy.remap, TypeFieldsWF.remap_congr h hs]
  | .handler h, hs => by simp only [CTy.remap, VWF.remap_congr h hs]
theorem CWFs.remap_congr : CWFs s B rs → (∀ r ∈ s, Resource.remap g₁ f₁ r = Resource.remap g₂ f₂ r) →
    CTys.remap g₁ f₁ rs = CTys.remap g₂ f₂ rs
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [CTys.remap, CWF.remap_congr h hr, CWFs.remap_congr hs hr]
theorem TypeFieldsWF.remap_congr : TypeFieldsWF s B fs →
    (∀ r ∈ s, Resource.remap g₁ f₁ r = Resource.remap g₂ f₂ r) →
    TypeFields.remap g₁ f₁ fs = TypeFields.remap g₂ f₂ fs
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [TypeFields.remap, CWF.remap_congr h hr, TypeFieldsWF.remap_congr hs hr]
end
end

section
variable (g₁ g₂ : CapRef → CapRef) (f₁ f₂ : Nat → Nat)
mutual
theorem VTy.remap_remap : ∀ t : VTy, (t.remap g₁ f₁).remap g₂ f₂ = t.remap (g₂ ∘ g₁) (f₂ ∘ f₁)
  | .tag _ | .never | .var _ | .cap _ => rfl
  | .tuple ts => by simp only [VTy.remap, VTys.remap_remap ts]
  | .union a b => by simp only [VTy.remap, VTy.remap_remap a, VTy.remap_remap b]
  | .mu x t => by simp only [VTy.remap, VTy.remap_remap t]
  | .thunk s r => by
    simp only [VTy.remap, CTy.remap_remap r, Scope.remap, List.map_map]
    congr 2; funext x; cases x <;> rfl
theorem VTys.remap_remap : ∀ ts : List VTy,
    VTys.remap g₂ f₂ (VTys.remap g₁ f₁ ts) = VTys.remap (g₂ ∘ g₁) (f₂ ∘ f₁) ts
  | [] => rfl
  | t :: ts => by simp only [VTys.remap, VTy.remap_remap t, VTys.remap_remap ts]
theorem CTy.remap_remap : ∀ r : CTy, (r.remap g₁ f₁).remap g₂ f₂ = r.remap (g₂ ∘ g₁) (f₂ ∘ f₁)
  | .ret t => by simp only [CTy.remap, VTy.remap_remap t]
  | .fn es vs cs r => by
    simp only [CTy.remap, VTys.remap_remap vs, CTys.remap_remap cs, CTy.remap_remap r, List.map_map]
  | .bundle fs => by simp only [CTy.remap, TypeFields.remap_remap fs]
  | .handler r caps => by simp only [CTy.remap, VTy.remap_remap r]
theorem CTys.remap_remap : ∀ rs : List CTy,
    CTys.remap g₂ f₂ (CTys.remap g₁ f₁ rs) = CTys.remap (g₂ ∘ g₁) (f₂ ∘ f₁) rs
  | [] => rfl
  | r :: rs => by simp only [CTys.remap, CTy.remap_remap r, CTys.remap_remap rs]
theorem TypeFields.remap_remap : ∀ fs : List (String × CTy),
    TypeFields.remap g₂ f₂ (TypeFields.remap g₁ f₁ fs) = TypeFields.remap (g₂ ∘ g₁) (f₂ ∘ f₁) fs
  | [] => rfl
  | (t, r) :: fs => by simp only [TypeFields.remap, CTy.remap_remap r, TypeFields.remap_remap fs]
end
end

theorem parameterRefs_mem {caps : List String} {r : Resource}
    (h : r ∈ refScope (parameterRefs caps)) : ∃ i c, r = .capability (.parameter i c) ∧ caps[i]? = some c := by
  simp only [refScope, parameterRefs, List.map_map, List.mem_map] at h
  obtain ⟨⟨c, i⟩, hm, rfl⟩ := h
  exact ⟨i, c, rfl, List.mem_zipIdx_iff_getElem?.mp hm⟩

theorem FunctionSig.type_eq (fn : FunctionSig) (refs : EffectSet) :
    fn.type refs = fn.base.remap (specializeRef refs) (fun k => k) := by
  unfold FunctionSig.type FunctionSig.base
  rw [CTy.specialize_eq]

theorem SigFormed.stable (h : SigFormed sig) (g : CapRef → CapRef) (f : Nat → Nat) : SigStable sig g f := by
  intro fn hfn refs hr
  have hl : refs.length = fn.capabilities.length := by
    unfold References at hr; rw [← hr, List.length_map]
  rw [FunctionSig.type_eq, FunctionSig.type_eq, CTy.remap_remap]
  apply CWF.remap_congr _ _ _ _ (h fn hfn)
  intro r hm
  obtain ⟨i, c, rfl, hc⟩ := parameterRefs_mem hm
  have hi : i < refs.length := by rw [hl]; exact (List.getElem?_eq_some_iff.mp hc).1
  simp [Resource.remap, specializeRef, List.getElem?_eq_getElem hi]

theorem refScope_parameter_callFree (caps : List String) : CallFree (refScope (parameterRefs caps)) := by
  intro k hk
  obtain ⟨i, c, he, _⟩ := parameterRefs_mem hk
  cases he

theorem SigFormed.closed (h : SigFormed sig) : SigClosed sig := by
  intro fn hfn refs σ
  rw [FunctionSig.type_eq]
  apply CWF.scopeSubst_fixed σ _ (CWF.remap _ _ (h fn hfn))
  intro k hk
  obtain ⟨r, hr, he⟩ := List.mem_map.mp hk
  obtain ⟨i, c, rfl, _⟩ := parameterRefs_mem hr
  cases he

/- The type of a function computation is formed in its scope. -/
theorem CompTy.fn_regular (h : CompTy sig s A Γ Δ es c r) : ∀ fs vs cs b, c = .fn fs vs cs b → CWF s [] r := by
  refine CompTy.rec
    (motive_1 := fun _ _ _ _ _ _ _ => True)
    (motive_2 := fun s _ _ _ _ c r _ => ∀ fs vs cs b, c = .fn fs vs cs b → CWF s [] r)
    (motive_3 := fun _ _ _ _ _ _ _ => True) (motive_4 := fun _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ _ => True) (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ => True)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals first | trivial | contradiction | assumption | solve_by_elim

theorem Program.WellTyped.formed {p : Program} (hp : p.WellTyped) : SigFormed p.signature := by
  intro fn hfn
  simp only [Program.signature] at hfn
  rw [List.mem_map] at hfn
  obtain ⟨d, hd, rfl⟩ := hfn
  obtain ⟨_, ht⟩ := (hp.2 d hd)
  exact CompTy.fn_regular ht _ _ _ _ rfl

def swapLabel (a b k : Nat) : Nat := if k = a then b else if k = b then a else k

def swapRef (a b : Nat) : CapRef → CapRef
  | .parameter i c => .parameter i c
  | .local l x c => .local (swapLabel a b l) x c

theorem swapLabel_swapLabel (a b k : Nat) : swapLabel a b (swapLabel a b k) = k := by
  unfold swapLabel
  by_cases h1 : k = a <;> by_cases h2 : k = b <;> by_cases h3 : a = b <;> simp_all

theorem swap_remapOK (a b : Nat) : RemapOK (swapRef a b) (swapLabel a b) where
  loc := fun _ _ _ => rfl
  inj := fun x y h => by
    have := congrArg (swapLabel a b) h
    rwa [swapLabel_swapLabel, swapLabel_swapLabel] at this
  fresh := fun L => ⟨L.map (swapLabel a b), fun l hl =>
    ⟨swapLabel a b l, swapLabel_swapLabel a b l, fun hm => hl (List.mem_map.mpr ⟨_, hm, swapLabel_swapLabel a b l⟩)⟩⟩

theorem swap_capOK (a b : Nat) (s : Scope) : CapOK (swapRef a b) s := by
  intro c _; cases c <;> rfl

theorem spec_remapOK (refs : EffectSet) : RemapOK (specializeRef refs) (fun k => k) where
  loc := fun _ _ _ => rfl
  inj := fun _ _ h => h
  fresh := fun L => ⟨L, fun l hl => ⟨l, rfl, hl⟩⟩

end Lumo.Soundness.Unified
