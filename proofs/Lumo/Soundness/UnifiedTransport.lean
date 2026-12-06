import Lumo.Soundness.UnifiedRenameId

/-! Weakening, value regularity, and transport of values between scopes. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem RenOK.weaken (hs : Included s s') (ha : ∀ l t, A.lookup l = some t → Resource.abort l ∈ s → A'.lookup l = some t) :
    RenOK idScope (fun i => i) (fun i => i) s A Γ Δ s' A' Γ Δ where
  scope := by rw [show Scope.subst idScope s = s from Scope.subst_id s]; exact hs
  abort := by intro l t hm hs; rw [VTy.scopeSubst_id]; exact ha l t hm hs
  vals := by intro i t hi; rw [VTy.scopeSubst_id]; exact hi
  comps := by
    intro i sc q hi
    exact ⟨sc, by rw [CTy.scopeSubst_id]; exact hi, by rw [Scope.subst_id]; exact fun _ h => h⟩

section
variable {sig : Signature} (hsig : sig.WellFormed) (hcl : SigClosed sig)
include hsig hcl

theorem CompTy.weaken (h : CompTy sig s A Γ Δ es c r) (ff : FrameFree c)
    (hs : Included s s') (ha : ∀ l t, A.lookup l = some t → Resource.abort l ∈ s → A'.lookup l = some t) : CompTy sig s' A' Γ Δ es c r := by
  have := CompTy.ren hsig hcl h ff (RenOK.weaken hs ha)
  rwa [Comp.rename_id, Comp.scopeSubst_id, CTy.scopeSubst_id] at this

theorem ValTy.weaken (h : ValTy sig s A Γ Δ v t) (ff : v.FrameFree)
    (hs : Included s s') (ha : ∀ l t, A.lookup l = some t → Resource.abort l ∈ s → A'.lookup l = some t) : ValTy sig s' A' Γ Δ v t := by
  have := ValTy.ren hsig hcl h ff (RenOK.weaken hs ha)
  rwa [Val.rename_id, Val.scopeSubst_id, VTy.scopeSubst_id] at this
end

/- Resources a type mentions outside thunk results. -/
inductive TopRes : VTy → Resource → Prop where
  | tuple : t ∈ ts → TopRes t r → TopRes (.tuple ts) r
  | left : TopRes a r → TopRes (.union a b) r
  | right : TopRes b r → TopRes (.union a b) r
  | mu : TopRes t r → TopRes (.mu x t) r
  | thunk : r ∈ captures → TopRes (.thunk captures q) r
  | cap : TopRes (.cap c) (.capability c)

theorem VWFs.mem (h : VWFs s B ts) (ht : t ∈ ts) : VWF s B t := by
  induction ts with
  | nil => cases ht
  | cons u us ih =>
    cases h with
    | cons hu hs =>
      rcases List.mem_cons.mp ht with rfl | ht
      · exact hu
      · exact ih hs ht

theorem VWF.topRes (h : VWF s B t) (hr : TopRes t r) : r ∈ s := by
  induction hr generalizing B with
  | tuple hm _ ih => cases h with | tuple hs => exact ih (hs.mem hm)
  | left _ ih => cases h with | union ha _ => exact ih ha
  | right _ ih => cases h with | union _ hb => exact ih hb
  | mu _ ih => cases h with | mu ht => exact ih ht
  | thunk hm => cases h with | thunk hi _ => exact hi _ hm
  | cap => cases h with | cap hm => exact hm

theorem VWF.ofTopRes (h : VWF s0 B t) : (∀ r, TopRes t r → r ∈ s) → VWF s B t := by
  refine VWF.rec
    (motive_1 := fun s0 B t _ => (∀ r, TopRes t r → r ∈ s) → VWF s B t)
    (motive_2 := fun s0 B ts _ => (∀ t ∈ ts, ∀ r, TopRes t r → r ∈ s) → VWFs s B ts)
    (motive_3 := fun _ _ _ _ => True) (motive_4 := fun _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ => True) ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals try trivial
  · exact .tag
  · rename_i hs ih ht
    exact .tuple (ih fun t hm r hr => ht r (.tuple hm hr))
  · rename_i ha hb iha ihb ht
    exact .union (iha fun r hr => ht r (.left hr)) (ihb fun r hr => ht r (.right hr))
  · exact .never
  · rename_i hx _
    exact .var hx
  · rename_i ht ih hr
    exact .mu (ih fun r h => hr r (.mu h))
  · rename_i hi hc _ hr
    exact .thunk (fun r h => hr r (.thunk h)) hc
  · rename_i hr
    exact .cap (hr _ .cap)
  · exact .nil
  · rename_i ht hts iht ihts hr
    exact .cons (iht fun r h => hr _ List.mem_cons_self r h)
      (ihts fun t hm r h => hr t (List.mem_cons_of_mem _ hm) r h)

theorem SubV.topRes (h : SubV a b) : ∀ r, TopRes a r → TopRes b r := by
  refine SubV.rec
    (motive_1 := fun a b _ => ∀ r, TopRes a r → TopRes b r)
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun as bs _ => ∀ t ∈ as, ∀ r, TopRes t r → ∃ u ∈ bs, TopRes u r)
    (motive_4 := fun _ _ _ => True) (motive_5 := fun _ _ _ => True)
    ?refl ?trans ?never ?ul ?ur ?ue ?tup ?thk ?_ ?_ ?_ ?_ ?_ ?_ ?nil ?cons ?_ ?_ ?_ ?_ h
  all_goals try (intros; exact True.intro)
  case refl => intros; rename_i hr; exact hr
  case trans => intros; rename_i iha ihb r hr; exact ihb r (iha r hr)
  case never => intros; rename_i hr; cases hr
  case ul => intros; rename_i hr; exact .left hr
  case ur => intros; rename_i hr; exact .right hr
  case ue =>
    intros; rename_i iha ihb r hr
    cases hr with
    | left h => exact iha r h
    | right h => exact ihb r h
  case tup =>
    intros; rename_i ih r hr
    cases hr with
    | tuple hm h =>
      obtain ⟨u, hu, h⟩ := ih _ hm r h
      exact .tuple hu h
  case thk =>
    intros; rename_i hi _ _ r hr
    cases hr with | thunk hm => exact .thunk (hi _ hm)
  case nil => intros; rename_i t hm r hr; cases hm
  case cons =>
    intros; rename_i iha ihs t hm r hr
    rcases List.mem_cons.mp hm with rfl | hm
    · exact ⟨_, List.mem_cons_self, iha r hr⟩
    · obtain ⟨u, hu, h⟩ := ihs t hm r hr
      exact ⟨u, List.mem_cons_of_mem _ hu, h⟩

theorem VTys.subst_eq_map (x : String) (u : VTy) (ts : List VTy) :
    VTys.subst x u ts = ts.map fun t => t.subst x u := by
  induction ts with
  | nil => rfl
  | cons t ts ih => simp [VTys.subst, ih]

theorem TopRes.subst (x : String) (u : VTy) (h : TopRes t r) : TopRes (t.subst x u) r := by
  induction h with
  | tuple hm _ ih =>
    simp only [VTy.subst, VTys.subst_eq_map]
    exact .tuple (List.mem_map.mpr ⟨_, hm, rfl⟩) ih
  | left _ ih => exact .left ih
  | right _ ih => exact .right ih
  | @mu t r y h ih =>
    by_cases hy : x = y
    · simp only [VTy.subst, hy, ↓reduceIte]; exact .mu h
    · simp only [VTy.subst, hy, ↓reduceIte]; exact .mu ih
  | thunk hm => exact .thunk hm
  | cap => exact .cap

theorem TopRes.subst_inv (x : String) (u : VTy) (h : TopRes T r) :
    ∀ t, T = t.subst x u → TopRes t r ∨ TopRes u r := by
  induction h with
  | @tuple t' ts' r hm h ih =>
    intro t he
    cases t <;> simp only [VTy.subst, reduceCtorEq, VTy.tuple.injEq] at he
    case var y =>
      by_cases hy : x = y
      · simp only [hy, ↓reduceIte] at he; subst he; exact .inr (.tuple hm h)
      · simp only [hy, ↓reduceIte, reduceCtorEq] at he
    case tuple ts =>
      subst he
      rw [VTys.subst_eq_map] at hm
      obtain ⟨t0, ht0, rfl⟩ := List.mem_map.mp hm
      rcases ih t0 rfl with h | h
      · exact .inl (.tuple ht0 h)
      · exact .inr h
    case mu => split at he <;> cases he
  | @left a r b h ih =>
    intro t he
    cases t <;> simp only [VTy.subst, reduceCtorEq, VTy.union.injEq] at he
    case var y =>
      by_cases hy : x = y
      · simp only [hy, ↓reduceIte] at he; subst he; exact .inr (.left h)
      · simp only [hy, ↓reduceIte, reduceCtorEq] at he
    case union a0 b0 =>
      rcases ih a0 he.1 with h | h
      · exact .inl (.left h)
      · exact .inr h
    case mu => split at he <;> cases he
  | @right b r a h ih =>
    intro t he
    cases t <;> simp only [VTy.subst, reduceCtorEq, VTy.union.injEq] at he
    case var y =>
      by_cases hy : x = y
      · simp only [hy, ↓reduceIte] at he; subst he; exact .inr (.right h)
      · simp only [hy, ↓reduceIte, reduceCtorEq] at he
    case union a0 b0 =>
      rcases ih b0 he.2 with h | h
      · exact .inl (.right h)
      · exact .inr h
    case mu => split at he <;> cases he
  | @mu t0 r y h ih =>
    intro t he
    cases t <;> simp only [VTy.subst, reduceCtorEq] at he
    case var z =>
      by_cases hz : x = z
      · simp only [hz, ↓reduceIte] at he; subst he; exact .inr (.mu h)
      · simp only [hz, ↓reduceIte, reduceCtorEq] at he
    case mu z t1 =>
      by_cases hz : x = z
      · simp only [hz, ↓reduceIte, VTy.mu.injEq] at he
        obtain ⟨rfl, rfl⟩ := he
        exact .inl (.mu h)
      · simp only [hz, ↓reduceIte, VTy.mu.injEq] at he
        obtain ⟨rfl, rfl⟩ := he
        rcases ih t1 rfl with h | h
        · exact .inl (.mu h)
        · exact .inr h
  | @thunk r captures q hm =>
    intro t he
    cases t <;> simp only [VTy.subst, reduceCtorEq, VTy.thunk.injEq] at he
    case var z =>
      by_cases hz : x = z
      · simp only [hz, ↓reduceIte] at he; subst he; exact .inr (.thunk hm)
      · simp only [hz, ↓reduceIte, reduceCtorEq] at he
    case thunk s0 q0 => exact .inl (.thunk (he.1 ▸ hm))
    case mu => split at he <;> cases he
  | @cap c =>
    intro t he
    cases t <;> simp only [VTy.subst, reduceCtorEq, VTy.cap.injEq] at he
    case var z =>
      by_cases hz : x = z
      · simp only [hz, ↓reduceIte] at he; subst he; exact .inr .cap
      · simp only [hz, ↓reduceIte, reduceCtorEq] at he
    case cap c0 => subst he; exact .inl .cap
    case mu => split at he <;> cases he

/- Every typed value has a well-formed type. -/
theorem ValTy.regular (h : ValTy sig s A Γ Δ v t) : VWF s [] t := by
  refine ValTy.rec
    (motive_1 := fun s _ _ _ _ t _ => VWF s [] t)
    (motive_2 := fun _ _ _ _ _ _ _ _ => True)
    (motive_3 := fun s _ _ _ _ ts _ => VWFs s [] ts)
    (motive_4 := fun _ _ _ _ _ _ _ => True) (motive_5 := fun _ _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True) (motive_7 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_8 := fun _ _ _ _ _ _ _ _ => True) (motive_9 := fun _ _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals try trivial
  all_goals try assumption
  · exact .tag
  · exact .cap (by assumption)
  · exact .tuple (by assumption)
  · exact .thunk (by assumption) (by assumption)
  · exact .nil
  · exact .cons (by assumption) (by assumption)

theorem VWF.unfold_of (hu : VWF s0 [] (t.subst x (.mu x t))) (hm : VWF s [] (.mu x t)) :
    VWF s [] (t.subst x (.mu x t)) :=
  VWF.ofTopRes hu fun r hr => by
    rcases TopRes.subst_inv x _ hr t rfl with h | h
    · exact hm.topRes (.mu h)
    · exact hm.topRes h

theorem VWF.mu_of (hm : VWF s0 [] (.mu x t)) (hu : VWF s [] (t.subst x (.mu x t))) :
    VWF s [] (.mu x t) :=
  VWF.ofTopRes hm fun r hr => by
    cases hr with | mu h => exact hu.topRes (TopRes.subst x _ h)

theorem VWF.sub_of (ht : VWF s0 [] t) (hs : SubV t u) (hu : VWF s [] u) : VWF s [] t :=
  VWF.ofTopRes ht fun r hr => hu.topRes (hs.topRes r hr)

section
variable {sig : Signature} (hsig : sig.WellFormed) (hcl : SigClosed sig)
include hsig hcl

/- A value keeps its type in any scope where that type is formed, given the
abort boundaries that scope can name. -/
theorem ValTy.transport (h : ValTy sig s A Γ Δ v t) :
    v.FrameFree → ∀ s' A', VWF s' [] t → (∀ l t, A.lookup l = some t → Resource.abort l ∈ s → Resource.abort l ∈ s' →
        A'.lookup l = some t) →
      ValTy sig s' A' Γ Δ v t := by
  refine ValTy.rec
    (motive_1 := fun s A Γ Δ v t _ => v.FrameFree → ∀ s' A', VWF s' [] t →
      (∀ l t, A.lookup l = some t → Resource.abort l ∈ s → Resource.abort l ∈ s' →
        A'.lookup l = some t) → ValTy sig s' A' Γ Δ v t)
    (motive_2 := fun _ _ _ _ _ _ _ _ => True)
    (motive_3 := fun s A Γ Δ vs ts _ => Vals.FrameFree vs → ∀ s' A', VWFs s' [] ts →
      (∀ l t, A.lookup l = some t → Resource.abort l ∈ s → Resource.abort l ∈ s' →
        A'.lookup l = some t) → ValsTy sig s' A' Γ Δ vs ts)
    (motive_4 := fun _ _ _ _ _ _ _ => True) (motive_5 := fun _ _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True) (motive_7 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_8 := fun _ _ _ _ _ _ _ _ => True) (motive_9 := fun _ _ _ _ _ _ _ _ _ _ => True)
    ?var ?tag ?cap ?tuple ?thunk ?roll ?unroll ?sub ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_
    ?_ ?nil ?cons ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; exact True.intro)
  case var =>
    intros; rename_i hi _ _ s' A' hw _
    exact .var hi hw
  case tag => intros; exact .tag
  case cap =>
    intros; rename_i _ s' A' hw _
    cases hw with | cap hm => exact .cap hm
  case tuple =>
    intros; rename_i ih ff s' A' hw ha
    cases hw with | tuple hw => exact .tuple (ih ff s' A' hw ha)
  case thunk =>
    intros; rename_i hi hw hb _ ff s' A' hw' ha
    cases hw' with
    | thunk hi' _ =>
      refine .thunk hi' hw (CompTy.weaken hsig hcl hb ff (fun _ h => h) ?_)
      intro l t hm hc
      rw [AbortEnv.lookup_restrict hc] at hm ⊢
      exact ha l t hm (hi _ hc) (hi' _ hc)
  case roll =>
    intros; rename_i hw hv ih ff s' A' hw' ha
    exact .roll hw' (ih ff s' A' (VWF.unfold_of hv.regular hw') ha)
  case unroll =>
    intros; rename_i hv hw hwu ih ff s' A' hw' ha
    have hm := VWF.mu_of hw hw'
    exact .unroll (ih ff s' A' hm ha) hm hw'
  case sub =>
    intros; rename_i hv hs hw ih ff s' A' hw' ha
    exact .sub (ih ff s' A' (VWF.sub_of hv.regular hs hw') ha) hs hw'
  case nil => intros; exact .nil
  case cons =>
    intros; rename_i ihv ihs ff s' A' hw ha
    cases hw with | cons hw hws => exact .cons (ihv ff.1 s' A' hw ha) (ihs ff.2 s' A' hws ha)
end

end Lumo.Soundness.Unified
