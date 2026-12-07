import Lumo.Soundness.UnifiedRenameId

/-! Weakening to a larger scope, value regularity, and transport of values between scopes. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/- The abort boundaries a scope `s` can name keep their entries in `A'`. -/
def AbortEnv.Keeps (s : Scope) (A A' : AbortEnv) : Prop :=
  ∀ l t mb, A.lookup l = some (t, mb) → Resource.abort l ∈ s →
    mb <:+ s ∧ Resource.abort l ∉ mb ∧ A'.lookup l = some (t, mb)

theorem RenOK.extend (hs : s <:+ s') (ha : AbortEnv.Keeps s A A') :
    RenOK (fun m => m) (fun i => i) (fun i => i) s A Γ Δ s' A' Γ Δ where
  reloc := Reloc.extend hs
  abort := fun l t mb hA hl =>
    let ⟨h1, h2, h3⟩ := ha l t mb hA hl
    ⟨h1, h2, mb, h3, List.suffix_refl _⟩
  vals := fun _ _ _ hi _ => hi
  comps := fun _ _ _ hi _ => hi
  plain := fun _ _ _ hi _ => ⟨_, hi⟩

/- A judgment holds in any scope that extends its own. -/
theorem CompTy.extend (h : CompTy sig s A Γ Δ es c r m) (ff : FrameFree c) (hs : s <:+ s')
    (ha : AbortEnv.Keeps s A A') : CompTy sig s' A' Γ Δ es c r m := by
  have := CompTy.ren h ff (RenOK.extend (Γ := Γ) (Δ := Δ) hs ha)
  rwa [Comp.rename_id] at this

theorem ValTy.extend (h : ValTy sig s A Γ Δ v t m) (ff : v.FrameFree) (hs : s <:+ s')
    (ha : AbortEnv.Keeps s A A') : ValTy sig s' A' Γ Δ v t m := by
  have := ValTy.ren h ff (RenOK.extend (Γ := Γ) (Δ := Δ) hs ha)
  rwa [Val.rename_id] at this

theorem AbortEnv.restrict_restrict (A : AbortEnv) (h : n <:+ m) :
    AbortEnv.restrict (AbortEnv.restrict A m) n = AbortEnv.restrict A n := by
  classical
  unfold AbortEnv.restrict
  rw [List.filter_filter]
  congr 1
  funext e
  by_cases hn : Resource.abort e.1 ∈ n
  · simp [hn, h.subset hn]
  · simp [hn]

/- A value depends only on its locality: it keeps its type in any scope containing that
locality, given the same abort boundaries inside it. -/
theorem ValTy.transport (h : ValTy sig s A Γ Δ v t m) :
    ∀ s' A', m <:+ s' → (∀ n, n <:+ m → AbortEnv.restrict A' n = AbortEnv.restrict A n) →
      ValTy sig s' A' Γ Δ v t m := by
  refine ValTy.rec
    (motive_1 := fun _ A Γ Δ v t m _ => ∀ s' A', m <:+ s' →
      (∀ n, n <:+ m → AbortEnv.restrict A' n = AbortEnv.restrict A n) → ValTy sig s' A' Γ Δ v t m)
    (motive_2 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_3 := fun _ A Γ Δ vs ts m _ => ∀ s' A', m <:+ s' →
      (∀ n, n <:+ m → AbortEnv.restrict A' n = AbortEnv.restrict A n) → ValsTy sig s' A' Γ Δ vs ts m)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True) (motive_5 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ _ _ => True) (motive_7 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_8 := fun _ _ _ _ _ _ _ _ _ => True) (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?var ?tag ?cap ?tuple ?thunk ?roll ?unroll ?sub ?vplain ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?nil ?cons ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; exact True.intro)
  case var =>
    intros; rename_i hi _ hw s' A' hm _
    exact .var hi hm hw
  case tag => intros; exact .tag
  case cap =>
    intros; rename_i hc _ s' A' hm _
    exact .cap hc hm
  case tuple =>
    intros; rename_i ih s' A' hm ha
    exact .tuple (ih s' A' hm ha)
  case thunk =>
    intros; rename_i hw hb _ s' A' hm ha
    rw [← ha _ (List.suffix_refl _)] at hb
    exact .thunk hm hw hb
  case roll =>
    intros; rename_i hw _ ih s' A' hm ha
    exact .roll hw (ih s' A' hm ha)
  case unroll =>
    intros; rename_i hw hwu ih s' A' hm ha
    exact .unroll (ih s' A' hm ha) hw hwu
  case sub =>
    intros; rename_i hs hw hmm _ ih s' A' hm ha
    exact .sub (ih s' A' (hmm.trans hm) fun n hn => ha n (hn.trans hmm)) hs hw hmm hm
  case vplain =>
    intros; rename_i hi hp hw _ _ _ _
    exact .plainVar hi hp hw
  case nil => intros; exact .nil
  case cons =>
    intros; rename_i hm' ihv ihs s' A' hm ha
    exact .cons (ihv s' A' hm ha) (ihs s' A' (hm'.trans hm) fun n hn => ha n (hn.trans hm')) hm'

end Lumo.Soundness.Unified

namespace Lumo.Soundness.Unified

/-! Abort environments are well formed: a boundary the scope can name keeps its outer
locality below it, and that locality does not contain the boundary. Every rule that adds
a boundary keeps this. -/

def AbortEnv.WF (s : Scope) (A : AbortEnv) : Prop :=
  ∀ l t mb, A.lookup l = some (t, mb) → Resource.abort l ∈ s → mb <:+ s ∧ Resource.abort l ∉ mb

theorem AbortEnv.WF.below (h : AbortEnv.WF s A) (hm : m <:+ s) (hA : A.lookup l = some (t, mb))
    (hl : Resource.abort l ∈ m) : mb <:+ m ∧ Resource.abort l ∉ mb := by
  obtain ⟨h1, h2⟩ := h l t mb hA (hm.subset hl)
  refine ⟨?_, h2⟩
  rcases List.suffix_or_suffix_of_suffix h1 hm with h | h
  · exact h
  · exact absurd (h.subset hl) h2

theorem AbortEnv.WF.suffix (h : AbortEnv.WF s A) (hm : m <:+ s) : AbortEnv.WF m A :=
  fun _ _ _ hA hl => h.below hm hA hl

theorem AbortEnv.WF.restrict (h : AbortEnv.WF s A) (hm : m <:+ s) :
    AbortEnv.WF m (AbortEnv.restrict A m) :=
  fun _ _ _ hA hl => h.below hm (AbortEnv.lookup_restrict_some hA).1 hl

theorem AbortEnv.WF.shift (h : AbortEnv.WF s A) :
    AbortEnv.WF (.call 0 :: Scope.shift s) (shiftAbortEnv A) := by
  intro l t mb hA hl
  rw [shiftAbortEnv_lookup] at hA
  cases hA0 : A.lookup l with
  | none => rw [hA0] at hA; cases hA
  | some e =>
    obtain ⟨t0, mb0⟩ := e
    rw [hA0] at hA; cases hA
    obtain ⟨h1, h2⟩ := h l t0 mb0 hA0 (abort_mem_shift hl)
    exact ⟨(Scope.shift_suffix h1).trans (List.suffix_cons _ _),
      fun hm => h2 ((Scope.mem_shift_noncall (by intro k hk; cases hk)).mp hm)⟩

theorem AbortEnv.WF.front {front : Scope} (h : AbortEnv.WF s A) (hna : ∀ k, Resource.abort k ∉ front) :
    AbortEnv.WF (front ++ s) A := by
  intro l t mb hA hl
  have hl' : Resource.abort l ∈ s := by
    rcases List.mem_append.mp hl with hl | hl
    · exact absurd hl (hna l)
    · exact hl
  obtain ⟨h1, h2⟩ := h l t mb hA hl'
  exact ⟨h1.trans (List.suffix_append _ _), h2⟩

theorem abort_mem_labels {s : Scope} (h : Resource.abort l ∈ s) : l ∈ Scope.labels s :=
  List.mem_flatMap.mpr ⟨_, h, by simp [Resource.labels]⟩

/- A new boundary `l`, fresh for `s`, whose value fits `mb` inside `s`. -/
theorem AbortEnv.WF.push {front : Scope} (h : AbortEnv.WF s A) (hl : l ∉ Scope.labels s) (hmb : mb <:+ s)
    (hna : ∀ k, Resource.abort k ∉ front) :
    AbortEnv.WF (.abort l :: (front ++ s)) ((l, (r, mb)) :: A) := by
  intro k t mb' hA hk
  by_cases hkl : k = l
  · subst hkl
    rw [AbortEnv.lookup_cons_self] at hA; cases hA
    exact ⟨(hmb.trans (List.suffix_append _ _)).trans (List.suffix_cons _ _),
      fun hm => hl (abort_mem_labels (hmb.subset hm))⟩
  · rw [AbortEnv.lookup_cons_ne _ _ hkl] at hA
    have hk' : Resource.abort k ∈ s := by
      rcases List.mem_cons.mp hk with he | hk
      · cases he; exact absurd rfl hkl
      · rcases List.mem_append.mp hk with hk | hk
        · exact absurd hk (hna k)
        · exact hk
    obtain ⟨h1, h2⟩ := h k t mb' hA hk'
    exact ⟨(h1.trans (List.suffix_append _ _)).trans (List.suffix_cons _ _), h2⟩

theorem AbortEnv.restrict_cons_fresh (A : AbortEnv) (hl : l ∉ Scope.labels m) :
    AbortEnv.restrict ((l, e) :: A) m = AbortEnv.restrict A m :=
  AbortEnv.restrict_cons_not A fun h => hl (abort_mem_labels h)

theorem Reloc.shift (m : Scope) : Reloc Scope.shift m (Scope.shift m) where
  top := List.suffix_refl _
  mono h1 _ := Scope.shift_suffix h1
  nil := rfl
  mem _ _ hr hc := (Scope.mem_shift_noncall hc).mpr hr

/- Re-indexing the variables of a judgment, keeping its scope. -/
theorem RenOK.reindex (hwf : AbortEnv.WF s A)
    (hv : ∀ (i : Nat) t k, Γ[i]? = some (t, k) → k <:+ s → Γ'[ρv i]? = some (t, k))
    (hc : ∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → sc <:+ s → Δ'[ρc i]? = some (sc, q))
    (hp : ∀ (i : Nat) t k, Γ[i]? = some (t, k) → t.plain = true → ∃ k', Γ'[ρv i]? = some (t, k')) :
    RenOK (fun m => m) ρv ρc s A Γ Δ s A Γ' Δ' where
  reloc := Reloc.extend (List.suffix_refl _)
  abort := fun l t mb hA hl => let ⟨h1, h2⟩ := hwf l t mb hA hl; ⟨h1, h2, mb, hA, List.suffix_refl _⟩
  vals := hv
  comps := hc
  plain := hp

/- Moving a judgment into a call opened inside its scope. -/
theorem RenOK.shiftIn (hwf : AbortEnv.WF s A)
    (hA : ∀ l t mb, A.lookup l = some (t, mb) → Resource.abort l ∈ s →
      A'.lookup l = some (t, Scope.shift mb))
    (hv : ∀ (i : Nat) t k, Γ[i]? = some (t, k) → k <:+ s → Γ'[ρv i]? = some (t, Scope.shift k))
    (hc : ∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → sc <:+ s →
      Δ'[ρc i]? = some (Scope.shift sc, q))
    (hp : ∀ (i : Nat) t k, Γ[i]? = some (t, k) → t.plain = true → ∃ k', Γ'[ρv i]? = some (t, k')) :
    RenOK Scope.shift ρv ρc s A Γ Δ (Scope.shift s) A' Γ' Δ' where
  reloc := Reloc.shift s
  abort := fun l t mb hA' hl =>
    let ⟨h1, h2⟩ := hwf l t mb hA' hl
    ⟨h1, h2, _, hA l t mb hA' hl, List.suffix_refl _⟩
  vals := hv
  comps := hc
  plain := hp

end Lumo.Soundness.Unified
