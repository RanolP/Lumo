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
variable (g₁ g₂ : CapRef → CapRef)
mutual
theorem VWF.remap_congr : VWF s B t → (∀ c, Resource.capability c ∈ s → g₁ c = g₂ c) →
    t.remap g₁ = t.remap g₂
  | .tag, _ | .bot_v, _ | .var _, _ => rfl
  | .tuple h, hs => by simp only [VTy.remap, VWFs.remap_congr h hs]
  | .union ha hb, hs => by simp only [VTy.remap, VWF.remap_congr ha hs, VWF.remap_congr hb hs]
  | .mu h, hs => by simp only [VTy.remap, VWF.remap_congr h hs]
  | .thunk hr, hs => by simp only [VTy.remap, CWF.remap_congr hr hs]
  | .cap hm, hs => by simp only [VTy.remap, hs _ hm]
theorem VWFs.remap_congr : VWFs s B ts → (∀ c, Resource.capability c ∈ s → g₁ c = g₂ c) →
    VTys.remap g₁ ts = VTys.remap g₂ ts
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [VTys.remap, VWF.remap_congr h hr, VWFs.remap_congr hs hr]
theorem CWF.remap_congr : CWF s B r → (∀ c, Resource.capability c ∈ s → g₁ c = g₂ c) →
    r.remap g₁ = r.remap g₂
  | .ret h, hs => by simp only [CTy.remap, VWF.remap_congr h hs]
  | .fn he hv hc hr, hs => by
    simp only [CTy.remap, VWFs.remap_congr hv hs, CWFs.remap_congr hc hs, CWF.remap_congr hr hs]
    congr 1
    exact List.map_congr_left fun c hc => hs c (he c hc)
  | .bundle h _, hs => by simp only [CTy.remap, TypeFieldsWF.remap_congr h hs]
  | .handler h, hs => by simp only [CTy.remap, VWF.remap_congr h hs]
  | .bot_c, _ => rfl
theorem CWFs.remap_congr : CWFs s B rs → (∀ c, Resource.capability c ∈ s → g₁ c = g₂ c) →
    CTys.remap g₁ rs = CTys.remap g₂ rs
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [CTys.remap, CWF.remap_congr h hr, CWFs.remap_congr hs hr]
theorem TypeFieldsWF.remap_congr : TypeFieldsWF s B fs →
    (∀ c, Resource.capability c ∈ s → g₁ c = g₂ c) →
    TypeFields.remap g₁ fs = TypeFields.remap g₂ fs
  | .nil, _ => rfl
  | .cons h hs, hr => by simp only [TypeFields.remap, CWF.remap_congr h hr, TypeFieldsWF.remap_congr hs hr]
end

mutual
theorem VTy.remap_remap : ∀ t : VTy, (t.remap g₁).remap g₂ = t.remap (g₂ ∘ g₁)
  | .tag _ | .bot_v | .var _ | .cap _ => rfl
  | .tuple ts => by simp only [VTy.remap, VTys.remap_remap ts]
  | .union a b => by simp only [VTy.remap, VTy.remap_remap a, VTy.remap_remap b]
  | .mu x t => by simp only [VTy.remap, VTy.remap_remap t]
  | .thunk r => by simp only [VTy.remap, CTy.remap_remap r]
theorem VTys.remap_remap : ∀ ts : List VTy,
    VTys.remap g₂ (VTys.remap g₁ ts) = VTys.remap (g₂ ∘ g₁) ts
  | [] => rfl
  | t :: ts => by simp only [VTys.remap, VTy.remap_remap t, VTys.remap_remap ts]
theorem CTy.remap_remap : ∀ r : CTy, (r.remap g₁).remap g₂ = r.remap (g₂ ∘ g₁)
  | .ret t => by simp only [CTy.remap, VTy.remap_remap t]
  | .fn es vs cs r => by
    simp only [CTy.remap, VTys.remap_remap vs, CTys.remap_remap cs, CTy.remap_remap r, List.map_map]
  | .bundle fs => by simp only [CTy.remap, TypeFields.remap_remap fs]
  | .handler r caps => by simp only [CTy.remap, VTy.remap_remap r]
  | .bot_c => rfl
theorem CTys.remap_remap : ∀ rs : List CTy,
    CTys.remap g₂ (CTys.remap g₁ rs) = CTys.remap (g₂ ∘ g₁) rs
  | [] => rfl
  | r :: rs => by simp only [CTys.remap, CTy.remap_remap r, CTys.remap_remap rs]
theorem TypeFields.remap_remap : ∀ fs : List (String × CTy),
    TypeFields.remap g₂ (TypeFields.remap g₁ fs) = TypeFields.remap (g₂ ∘ g₁) fs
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
    fn.type refs = fn.base.remap (specializeRef refs) := by
  unfold FunctionSig.type FunctionSig.base
  rw [CTy.specialize_eq]

theorem SigFormed.stable (h : SigFormed sig) (g : CapRef → CapRef) : SigStable sig g := by
  intro fn hfn refs hr
  have hl : refs.length = fn.capabilities.length := by
    unfold References at hr; rw [← hr, List.length_map]
  rw [FunctionSig.type_eq, FunctionSig.type_eq, CTy.remap_remap]
  apply CWF.remap_congr _ _ (h fn hfn)
  intro r hm
  obtain ⟨i, c, he, hc⟩ := parameterRefs_mem hm
  cases he
  have hi : i < refs.length := by rw [hl]; exact (List.getElem?_eq_some_iff.mp hc).1
  simp [specializeRef, List.getElem?_eq_getElem hi]

/- The type of a function computation is formed in its scope. -/
theorem CompTy.fn_regular (h : CompTy sig s A Γ Δ es c r m) :
    ∀ fs vs cs b, c = .fn fs vs cs b → CWF m [] r := by
  comp_rec (fun _ _ _ _ _ _ _ _ => True)
    (fun _ _ _ _ _ c r m _ => ∀ fs vs cs b, c = .fn fs vs cs b → CWF m [] r) h
  case cplain =>
    intros; rename_i hp ih fs vs cs b he
    cases ih fs vs cs b he with
    | ret hw => exact .ret (VWF.plain hw hp)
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

theorem swap_remapOK (a b : Nat) : RemapOK (swapRef a b) (swapLabel a b) (swapLabel a b) :=
  RemapOK.same (fun _ _ _ => rfl) (fun x y h => by
    have := congrArg (swapLabel a b) h
    rwa [swapLabel_swapLabel, swapLabel_swapLabel] at this)
    (fun L => ⟨L.map (swapLabel a b), fun l hl =>
      ⟨swapLabel a b l, swapLabel_swapLabel a b l, fun hm => hl (List.mem_map.mpr ⟨_, hm, swapLabel_swapLabel a b l⟩)⟩⟩)

/- Swapping two abort boundaries only, keeping every capability. -/
theorem abortSwap_remapOK (a b : Nat) : RemapOK (fun c => c) (fun k => k) (swapLabel a b) := by
  have key : ∀ L : List Nat, ∃ L' : List Nat, ∀ l, l ∉ L' → ∀ s : Scope,
      l ∉ Scope.labels (Scope.remap (fun c => c) (swapLabel a b) s) → l ∉ L ∧ l ∉ Scope.labels s ∧
        swapLabel a b l = l := by
    intro L
    refine ⟨a :: b :: L, fun l hl s hs => ?_⟩
    simp only [List.mem_cons, not_or] at hl
    obtain ⟨hla, hlb, hlL⟩ := hl
    have hsw : swapLabel a b l = l := by simp [swapLabel, hla, hlb]
    refine ⟨hlL, fun hm => hs ?_, hsw⟩
    obtain ⟨r, hr, hl⟩ := List.mem_flatMap.mp hm
    refine List.mem_flatMap.mpr ⟨_, List.mem_map_of_mem hr, ?_⟩
    cases r with
    | capability c => simpa [Resource.remap] using hl
    | abort k => simp [Resource.labels] at hl; subst hl; simp [Resource.remap, Resource.labels, hsw]
    | call k => simp [Resource.labels] at hl
  refine ⟨fun _ _ _ => rfl, fun x y h => ?_, fun L => ?_, fun L => ?_⟩
  · have := congrArg (swapLabel a b) h
    rwa [swapLabel_swapLabel, swapLabel_swapLabel] at this
  · obtain ⟨L', h⟩ := key L
    exact ⟨L', fun l hl s hs => let ⟨h1, h2, h3⟩ := h l hl s hs; ⟨l, h3, h1, h2⟩⟩
  · obtain ⟨L', h⟩ := key L
    exact ⟨L', fun l hl s hs => let ⟨h1, h2, _⟩ := h l hl s hs; ⟨l, rfl, h1, h2⟩⟩

theorem swap_capOK (a b : Nat) (s : Scope) : CapOK (swapRef a b) s := by
  intro c _; cases c <;> rfl

theorem spec_remapOK (refs : EffectSet) : RemapOK (specializeRef refs) (fun k => k) (fun k => k) :=
  RemapOK.same (fun _ _ _ => rfl) (fun _ _ h => h) (fun L => ⟨L, fun l hl => ⟨l, rfl, hl⟩⟩)

end Lumo.Soundness.Unified
