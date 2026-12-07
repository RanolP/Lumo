import Lumo.Soundness.UnifiedTypes
import Lumo.Soundness.UnifiedSyntaxSubst
import Lumo.Soundness.UnifiedTheorems

/-! Relocation: renaming variables and moving a judgment to another scope chain preserve
typing of frame-free terms. A locality is a suffix of the scope; relocation maps localities
monotonically along the chain. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem operation_closed (hsig : sig.WellFormed) (ho : OperationAt sig cap op o) :
    VWFs [] [] o.params ∧ VWF [] [] o.result := by
  obtain ⟨d, hd, _, hm, _⟩ := ho
  exact (hsig.2.2 d hd).2.1 o hm

theorem upRen_zero (ρ : Nat → Nat) : upRen 0 ρ = ρ := by
  funext i; simp [upRen, Core.upRen]

theorem lookup_append_upRen {α β : Type} {Γ : List α} {Γ' : List β} {ρ : Nat → Nat} {f : α → β}
    (h : ∀ i t, Γ[i]? = some t → Γ'[ρ i]? = some (f t)) (ts : List α) :
    ∀ i t, (ts ++ Γ)[i]? = some t → (ts.map f ++ Γ')[upRen ts.length ρ i]? = some (f t) := by
  intro i t hi
  by_cases hn : i < ts.length
  · simp only [upRen, Core.upRen, hn, ↓reduceIte]
    rw [List.getElem?_append_left hn] at hi
    rw [List.getElem?_append_left (by simpa using hn), List.getElem?_map, hi]; rfl
  · simp only [upRen, Core.upRen, hn, ↓reduceIte]
    rw [List.getElem?_append_right (by omega)] at hi
    rw [List.getElem?_append_right (by simp), List.length_map]
    simpa using h _ _ hi

theorem lookup_map {α β : Type} {xs : List α} {f : α → β} {i : Nat} {y : β}
    (h : (xs.map f)[i]? = some y) : ∃ x, xs[i]? = some x ∧ y = f x := by
  rw [List.getElem?_map] at h
  cases hx : xs[i]? with
  | none => simp [hx] at h
  | some x => simp [hx] at h; exact ⟨x, rfl, h.symm⟩

mutual
theorem patternBindings_length : ∀ (p : Pat) (t : VTy), (patternBindings p t).length = p.arity
  | .tag _, _ => by simp [patternBindings, Core.Pat.arity]
  | .capture, _ => by simp [patternBindings, Core.Pat.arity]
  | .tuple ps, t => by
    simp only [patternBindings, Core.Pat.arity]; exact patternFields_length ps t 0
theorem patternFields_length : ∀ (ps : List Pat) (t : VTy) (i : Nat),
    (patternFields ps t i).length = (ps.map Core.Pat.arity).sum
  | [], _, _ => rfl
  | p :: ps, t, i => by
    simp only [patternFields, List.length_append, patternBindings_length,
      patternFields_length ps t (i + 1), List.map_cons, List.sum_cons]
end


-- RELOC
/-! Scope chains. -/

def Resource.unshift : Resource → Resource
  | .call (k + 1) => .call k
  | r => r

def Scope.unshift (s : Scope) : Scope := s.map Resource.unshift

theorem Resource.unshift_shift (r : Resource) : r.shift.unshift = r := by
  cases r <;> rfl

theorem Scope.unshift_shift (s : Scope) : Scope.unshift (Scope.shift s) = s := by
  simp [Scope.unshift, Scope.shift, Function.comp_def, Resource.unshift_shift]

theorem Resource.shift_injective : Function.Injective Resource.shift := fun a b h => by
  rw [← Resource.unshift_shift a, h, Resource.unshift_shift]

theorem Scope.shift_suffix {a b : Scope} (h : a <:+ b) : Scope.shift a <:+ Scope.shift b :=
  h.map _

theorem Scope.suffix_shift {m s : Scope} (h : m <:+ Scope.shift s) :
    ∃ m0, m0 <:+ s ∧ m = Scope.shift m0 :=
  List.suffix_map_iff.mp h

theorem Scope.suffix_shift_iff {a b : Scope} : Scope.shift a <:+ Scope.shift b ↔ a <:+ b := by
  refine ⟨fun h => ?_, Scope.shift_suffix⟩
  obtain ⟨c, hc, he⟩ := Scope.suffix_shift h
  have : a = c := (List.map_inj_right fun _ _ h => Resource.shift_injective h).mp he
  subst this; exact hc

theorem Scope.mem_shift_noncall {r : Resource} {s : Scope} (hc : ∀ k, r ≠ .call k) :
    r ∈ Scope.shift s ↔ r ∈ s := by
  constructor
  · intro hr
    obtain ⟨r0, h0, he⟩ := List.mem_map.mp hr
    have : r0 = r := by
      cases r0 with
      | call k => subst he; exact absurd rfl (hc (k + 1))
      | _ => exact he
    subst this; exact h0
  · intro hr
    have : r.shift = r := by cases r <;> simp_all [Resource.shift]
    exact List.mem_map.mpr ⟨r, hr, this⟩

theorem call_zero_not_mem_shift (s : Scope) : Resource.call 0 ∉ Scope.shift s := by
  intro h
  obtain ⟨r, _, he⟩ := List.mem_map.mp h
  cases r <;> simp [Resource.shift] at he

theorem suffix_call_split {m s : Scope} (h : m <:+ .call 0 :: Scope.shift s) :
    m = .call 0 :: Scope.shift s ∨ ∃ m0, m0 <:+ s ∧ m = Scope.shift m0 := by
  rcases List.suffix_cons_iff.mp h with h | h
  · exact .inl h
  · exact .inr (Scope.suffix_shift h)

theorem shift_suffix_call {m s : Scope} (h : Scope.shift m <:+ .call 0 :: Scope.shift s) : m <:+ s := by
  rcases suffix_call_split h with h | ⟨m0, h0, he⟩
  · exact absurd (h ▸ List.mem_cons_self) (call_zero_not_mem_shift m)
  · have : m = m0 := (List.map_inj_right fun _ _ h => Resource.shift_injective h).mp he
    subst this; exact h0

theorem Scope.labels_of_mem {s s' : Scope} (h : ∀ r ∈ s, (∀ k, r ≠ .call k) → r ∈ s') :
    Included (Scope.labels s) (Scope.labels s') := by
  intro l hl
  obtain ⟨r, hr, hl⟩ := List.mem_flatMap.mp hl
  cases r with
  | call k => simp [Resource.labels] at hl
  | capability c => exact List.mem_flatMap.mpr ⟨_, h _ hr (by intro k hk; cases hk), hl⟩
  | abort k => exact List.mem_flatMap.mpr ⟨_, h _ hr (by intro k hk; cases hk), hl⟩

/-! Relocation of localities. `f` maps the localities of the source chain `s`, its
suffixes, to suffixes of the target chain `s'`, keeping their order and their
capabilities and abort boundaries. -/

structure Reloc (f : Scope → Scope) (s s' : Scope) : Prop where
  top : f s <:+ s'
  mono : ∀ {m₁ m₂ : Scope}, m₁ <:+ m₂ → m₂ <:+ s → f m₁ <:+ f m₂
  nil : f [] = []
  mem : ∀ {m : Scope}, m <:+ s → ∀ r ∈ m, (∀ k, r ≠ .call k) → r ∈ f m

namespace Reloc

theorem suf (R : Reloc f s s') (h : m <:+ s) : f m <:+ s' :=
  (R.mono h (List.suffix_refl _)).trans R.top

theorem memS (R : Reloc f s s') (hr : r ∈ s) (hc : ∀ k, r ≠ .call k) : r ∈ s' :=
  R.top.subset (R.mem (List.suffix_refl _) r hr hc)

theorem caps (R : Reloc f s s') :
    ∀ c, Resource.capability c ∈ s → Resource.capability c ∈ s' :=
  fun _ h => R.memS h (by intro k hk; cases hk)

theorem capsAt (R : Reloc f s s') (h : m <:+ s) :
    ∀ c, Resource.capability c ∈ m → Resource.capability c ∈ f m :=
  fun _ hc => R.mem h _ hc (by intro k hk; cases hk)

theorem labels (R : Reloc f s s') : Included (Scope.labels s) (Scope.labels s') :=
  Scope.labels_of_mem fun _ hr hc => R.memS hr hc

theorem capabilities (R : Reloc f s s') (h : m <:+ s) :
    Included (Scope.capabilities m) (Scope.capabilities (f m)) := by
  intro c hc
  obtain ⟨r, hr, he⟩ := List.mem_filterMap.mp hc
  cases r with
  | capability c' =>
    simp only [Option.some.injEq] at he; subst he
    exact List.mem_filterMap.mpr ⟨_, R.mem h _ hr (by intro k hk; cases hk), rfl⟩
  | _ => simp at he

theorem extend (h : s <:+ s') : Reloc (fun m => m) s s' :=
  ⟨h, fun h1 _ => h1, rfl, fun _ _ hr _ => hr⟩

/- A captured scope `m` of the source moves to `f m`. -/
theorem restrict (R : Reloc f s s') (h : m <:+ s) : Reloc f m (f m) where
  top := List.suffix_refl _
  mono h1 h2 := R.mono h1 (h2.trans h)
  nil := R.nil
  mem h1 := R.mem (h1.trans h)

end Reloc

/- Resources pushed in front of both chains stay in front. -/
noncomputable def frontLoc (f : Scope → Scope) (s s' : Scope) (m : Scope) : Scope := by
  classical exact if m <:+ s then f m else m.take (m.length - s.length) ++ s'

theorem frontLoc_of_suffix (h : m <:+ s) : frontLoc f s s' m = f m := by
  unfold frontLoc; simp [h]

theorem frontLoc_split (hne : t ≠ []) : frontLoc f s s' (t ++ s) = t ++ s' := by
  have hn : ¬ (t ++ s) <:+ s := by
    intro h
    have := h.length_le
    simp only [List.length_append] at this
    exact hne (List.eq_nil_of_length_eq_zero (by omega))
  unfold frontLoc; simp [hn]

theorem suffix_front_split (h : m <:+ front ++ s) (hn : ¬ m <:+ s) :
    ∃ t, t <:+ front ∧ t ≠ [] ∧ m = t ++ s := by
  obtain ⟨p, hp⟩ := h
  rcases List.append_eq_append_iff.mp hp with ⟨a, hf, hm⟩ | ⟨c, _, hs⟩
  · refine ⟨a, ⟨p, hf.symm⟩, ?_, hm⟩
    rintro rfl; exact hn (by rw [hm]; exact List.suffix_refl _)
  · exact absurd ⟨c, hs.symm⟩ hn

theorem Reloc.front (R : Reloc f s s') (front : Scope) :
    Reloc (frontLoc f s s') (front ++ s) (front ++ s') where
  top := by
    by_cases hf : front = []
    · subst hf; simp only [List.nil_append]; rw [frontLoc_of_suffix (List.suffix_refl _)]; exact R.top
    · rw [frontLoc_split hf]; exact List.suffix_refl _
  mono := by
    intro m₁ m₂ h12 h2
    by_cases hs2 : m₂ <:+ s
    · rw [frontLoc_of_suffix (h12.trans hs2), frontLoc_of_suffix hs2]; exact R.mono h12 hs2
    · obtain ⟨t₂, -, hne₂, rfl⟩ := suffix_front_split h2 hs2
      rw [frontLoc_split hne₂]
      by_cases hs1 : m₁ <:+ s
      · rw [frontLoc_of_suffix hs1]; exact (R.suf hs1).trans (List.suffix_append _ _)
      · obtain ⟨t₁, -, hne₁, rfl⟩ := suffix_front_split (h12.trans h2) hs1
        rw [frontLoc_split hne₁]
        exact (List.suffix_append_inj_of_length_eq rfl).mpr
          ⟨((List.suffix_append_inj_of_length_eq rfl).mp h12).1, rfl⟩
  nil := by rw [frontLoc_of_suffix List.nil_suffix]; exact R.nil
  mem := by
    intro m hm r hr hc
    by_cases hs : m <:+ s
    · rw [frontLoc_of_suffix hs]; exact R.mem hs r hr hc
    · obtain ⟨t, -, hne, rfl⟩ := suffix_front_split hm hs
      rw [frontLoc_split hne]
      rcases List.mem_append.mp hr with hr | hr
      · exact List.mem_append_left _ hr
      · exact List.mem_append_right _ (R.memS hr hc)

/- Entering a call: the call scope maps to the target's call scope, the rest shifts. -/
noncomputable def liftLoc (f : Scope → Scope) (s s' : Scope) (m : Scope) : Scope := by
  classical exact if m = .call 0 :: Scope.shift s then .call 0 :: Scope.shift s'
    else Scope.shift (f (Scope.unshift m))

theorem liftLoc_shift (f : Scope → Scope) (s s' m : Scope) :
    liftLoc f s s' (Scope.shift m) = Scope.shift (f m) := by
  have hn : Scope.shift m ≠ .call 0 :: Scope.shift s :=
    fun h => call_zero_not_mem_shift m (h ▸ List.mem_cons_self)
  unfold liftLoc; simp [hn, Scope.unshift_shift]

theorem liftLoc_top (f : Scope → Scope) (s s' : Scope) :
    liftLoc f s s' (.call 0 :: Scope.shift s) = .call 0 :: Scope.shift s' := by
  unfold liftLoc; simp

theorem Reloc.lift (R : Reloc f s s') :
    Reloc (liftLoc f s s') (.call 0 :: Scope.shift s) (.call 0 :: Scope.shift s') where
  top := by rw [liftLoc_top]; exact List.suffix_refl _
  mono := by
    intro m₁ m₂ h12 h2
    rcases suffix_call_split h2 with rfl | ⟨n₂, hn₂, rfl⟩
    · rw [liftLoc_top]
      rcases suffix_call_split h12 with rfl | ⟨n₁, hn₁, rfl⟩
      · rw [liftLoc_top]; exact List.suffix_refl _
      · rw [liftLoc_shift]; exact (Scope.shift_suffix (R.suf hn₁)).trans (List.suffix_cons _ _)
    · obtain ⟨n₁, hn₁, rfl⟩ := Scope.suffix_shift h12
      rw [liftLoc_shift, liftLoc_shift]; exact Scope.shift_suffix (R.mono hn₁ hn₂)
  nil := by
    show liftLoc f s s' (Scope.shift []) = Scope.shift []
    rw [liftLoc_shift, R.nil]
  mem := by
    intro m hm r hr hc
    rcases suffix_call_split hm with rfl | ⟨n, hn, rfl⟩
    · rw [liftLoc_top]
      rcases List.mem_cons.mp hr with rfl | hr
      · exact absurd rfl (hc 0)
      · exact List.mem_cons_of_mem _
          ((Scope.mem_shift_noncall hc).mpr (R.memS ((Scope.mem_shift_noncall hc).mp hr) hc))
    · rw [liftLoc_shift]
      exact (Scope.mem_shift_noncall hc).mpr (R.mem hn r ((Scope.mem_shift_noncall hc).mp hr) hc)

/-! Relocating a typing context. Abort boundaries keep their outer locality below the
boundary; variables usable at the source keep their types and move their localities. -/

theorem shiftAbortEnv_lookup (A : AbortEnv) (l : Nat) :
    (shiftAbortEnv A).lookup l = (A.lookup l).map fun e => (e.1, Scope.shift e.2) := by
  induction A with
  | nil => rfl
  | cons e A ih =>
    obtain ⟨k, t, m⟩ := e
    by_cases hk : l = k
    · subst hk
      simp only [shiftAbortEnv, List.map_cons]
      rw [AbortEnv.lookup_cons_self, AbortEnv.lookup_cons_self]; rfl
    · simp only [shiftAbortEnv, List.map_cons]
      rw [AbortEnv.lookup_cons_ne _ _ hk, AbortEnv.lookup_cons_ne _ _ hk]
      exact ih

theorem abort_mem_shift {s : Scope} (h : Resource.abort l ∈ (Resource.call 0 :: Scope.shift s)) :
    Resource.abort l ∈ s := by
  rcases List.mem_cons.mp h with h | h
  · cases h
  · exact (Scope.mem_shift_noncall (by intro k hk; cases hk)).mp h

structure RenOK (f : Scope → Scope) (ρv ρc : Nat → Nat) (s : Scope) (A : AbortEnv)
    (Γ : ValueContext) (Δ : ComputationContext) (s' : Scope) (A' : AbortEnv)
    (Γ' : ValueContext) (Δ' : ComputationContext) : Prop where
  reloc : Reloc f s s'
  /- A boundary's value keeps fitting its entry; plain data fits every entry (spec :180). -/
  abort : ∀ l t mb, A.lookup l = some (t, mb) → Resource.abort l ∈ s →
    mb <:+ s ∧ Resource.abort l ∉ mb ∧ ∃ mb', A'.lookup l = some (t, mb') ∧
      (f mb <:+ mb' ∨ t.plain = true)
  vals : ∀ (i : Nat) t m, Γ[i]? = some (t, m) → m <:+ s → Γ'[ρv i]? = some (t, f m)
  comps : ∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → sc <:+ s → Δ'[ρc i]? = some (f sc, q)
  /- A variable holding plain data may be used anywhere, so it keeps some binding. -/
  plain : ∀ (i : Nat) t m, Γ[i]? = some (t, m) → t.plain = true → ∃ m', Γ'[ρv i]? = some (t, m')

theorem lookup_append_upRen' {α : Type} {Γ Γ' ts ts' : List α} {ρ : Nat → Nat} {P : α → Prop}
    {g : α → α} (h : ∀ (i : Nat) e, Γ[i]? = some e → P e → Γ'[ρ i]? = some (g e))
    (hl : ts.length = ts'.length) (ht : ∀ (i : Nat) e, ts[i]? = some e → P e → ts'[i]? = some (g e)) :
    ∀ (i : Nat) e, (ts ++ Γ)[i]? = some e → P e → (ts' ++ Γ')[upRen ts.length ρ i]? = some (g e) := by
  intro i e hi hp
  by_cases hn : i < ts.length
  · simp only [upRen, Core.upRen, hn, ↓reduceIte]
    rw [List.getElem?_append_left hn] at hi
    rw [List.getElem?_append_left (by omega)]
    exact ht i e hi hp
  · simp only [upRen, Core.upRen, hn, ↓reduceIte]
    rw [List.getElem?_append_right (by omega)] at hi
    rw [List.getElem?_append_right (by omega), ← hl, Nat.add_sub_cancel_left]
    exact h _ _ hi hp

theorem lookup_append_upRen_plain {Γ Γ' ts ts' : ValueContext} {ρ : Nat → Nat}
    (h : ∀ (i : Nat) t m, Γ[i]? = some (t, m) → t.plain = true → ∃ m', Γ'[ρ i]? = some (t, m'))
    (hl : ts.length = ts'.length)
    (ht : ∀ (i : Nat) t m, ts[i]? = some (t, m) → ∃ m', ts'[i]? = some (t, m')) :
    ∀ (i : Nat) t m, (ts ++ Γ)[i]? = some (t, m) → t.plain = true →
      ∃ m', (ts' ++ Γ')[upRen ts.length ρ i]? = some (t, m') := by
  intro i t m hi hp
  by_cases hn : i < ts.length
  · simp only [upRen, Core.upRen, hn, ↓reduceIte]
    rw [List.getElem?_append_left hn] at hi
    rw [List.getElem?_append_left (by omega)]
    exact ht i t m hi
  · simp only [upRen, Core.upRen, hn, ↓reduceIte]
    rw [List.getElem?_append_right (by omega)] at hi
    rw [List.getElem?_append_right (by omega), ← hl, Nat.add_sub_cancel_left]
    exact h _ _ _ hi hp

theorem RenOK.append (h : RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ') (ts ts' : ValueContext)
    (hl : ts.length = ts'.length)
    (ht : ∀ (i : Nat) t m, ts[i]? = some (t, m) → m <:+ s → ts'[i]? = some (t, f m))
    (htp : ∀ (i : Nat) t m, ts[i]? = some (t, m) → ∃ m', ts'[i]? = some (t, m')) :
    RenOK f (upRen ts.length ρv) ρc s A (ts ++ Γ) Δ s' A' (ts' ++ Γ') Δ' where
  reloc := h.reloc
  abort := h.abort
  vals := fun i t m hi hm =>
    lookup_append_upRen' (P := fun e => e.2 <:+ s) (g := fun e => (e.1, f e.2))
      (fun i e he hp => h.vals i e.1 e.2 he hp) hl (fun i e he hp => ht i e.1 e.2 he hp) i (t, m) hi hm
  comps := h.comps
  plain := lookup_append_upRen_plain h.plain hl htp

theorem RenOK.append_map (h : RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ') (ts : List VTy) (m : Scope)
    (m' : Scope) (hm : m <:+ s → f m = m') :
    RenOK f (upRen ts.length ρv) ρc s A (ts.map (·, m) ++ Γ) Δ s' A' (ts.map (·, m') ++ Γ') Δ' := by
  have := h.append (ts.map (·, m)) (ts.map (·, m')) (by simp) (by
    intro i t n hi hn
    rw [List.getElem?_map] at hi ⊢
    cases hx : ts[i]? with
    | none => simp [hx] at hi
    | some x =>
      simp only [hx, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi ⊢
      obtain ⟨rfl, rfl⟩ := hi
      exact ⟨rfl, (hm hn).symm⟩) (by
    intro i t n hi
    rw [List.getElem?_map] at hi ⊢
    cases hx : ts[i]? with
    | none => simp [hx] at hi
    | some x =>
      simp only [hx, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi ⊢
      exact ⟨m', hi.1, rfl⟩)
  simpa using this

/- Pushing resources in front of the scope; no usable variable lives among them. -/
theorem RenOK.front (h : RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ') (front : Scope)
    (hna : ∀ k, Resource.abort k ∉ front)
    (hΓ : ∀ (i : Nat) t m, Γ[i]? = some (t, m) → m <:+ front ++ s → m <:+ s)
    (hΔ : ∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → sc <:+ front ++ s → sc <:+ s) :
    RenOK (frontLoc f s s') ρv ρc (front ++ s) A Γ Δ (front ++ s') A' Γ' Δ' where
  reloc := h.reloc.front front
  abort := by
    intro l t mb hA hl
    have hl' : Resource.abort l ∈ s := by
      rcases List.mem_append.mp hl with hl | hl
      · exact absurd hl (hna l)
      · exact hl
    obtain ⟨hmb, hn, mb', h1, h2⟩ := h.abort l t mb hA hl'
    exact ⟨hmb.trans (List.suffix_append _ _), hn, mb', h1, by rw [frontLoc_of_suffix hmb]; exact h2⟩
  vals := by
    intro i t m hi hm
    have := hΓ i t m hi hm
    rw [frontLoc_of_suffix this]; exact h.vals i t m hi this
  comps := by
    intro i sc q hi hm
    have := hΔ i sc q hi hm
    rw [frontLoc_of_suffix this]; exact h.comps i sc q hi this
  plain := h.plain

/- A clause call: an abort boundary whose value leaves to the handler's scope. -/
theorem RenOK.clause (h : RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ') (l : Nat) (r : VTy)
    (hl : l ∉ Scope.labels s)
    (hΓ : ∀ (i : Nat) t m, Γ[i]? = some (t, m) → m <:+ .abort l :: s → m <:+ s)
    (hΔ : ∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → sc <:+ .abort l :: s → sc <:+ s) :
    RenOK (frontLoc f s s') ρv ρc (.abort l :: s) ((l, (r, s)) :: A) Γ Δ
      (.abort l :: s') ((l, (r, s')) :: A') Γ' Δ' where
  reloc := h.reloc.front [.abort l]
  abort := by
    intro k t mb hA hk
    by_cases hkl : k = l
    · subst hkl
      rw [AbortEnv.lookup_cons_self] at hA; cases hA
      refine ⟨List.suffix_cons _ _, fun hm => hl ?_, s', AbortEnv.lookup_cons_self _ _ _, .inl ?_⟩
      · exact List.mem_flatMap.mpr ⟨_, hm, by simp [Resource.labels]⟩
      · rw [frontLoc_of_suffix (List.suffix_refl _)]; exact h.reloc.top
    · rw [AbortEnv.lookup_cons_ne _ _ hkl] at hA
      have hk' : Resource.abort k ∈ s := by
        rcases List.mem_cons.mp hk with he | hk
        · cases he; exact absurd rfl hkl
        · exact hk
      obtain ⟨hmb, hn, mb', h1, h2⟩ := h.abort k t mb hA hk'
      exact ⟨hmb.trans (List.suffix_cons _ _), hn, mb', by rw [AbortEnv.lookup_cons_ne _ _ hkl]; exact h1,
        by rw [frontLoc_of_suffix hmb]; exact h2⟩
  vals := by
    intro i t m hi hm
    have := hΓ i t m hi hm
    rw [frontLoc_of_suffix this]; exact h.vals i t m hi this
  comps := by
    intro i sc q hi hm
    have := hΔ i sc q hi hm
    rw [frontLoc_of_suffix this]; exact h.comps i sc q hi this
  plain := h.plain

/- A thunk, handler, or function captures a suffix `m` of the scope. -/
theorem RenOK.restrict (h : RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ') (hm : m <:+ s) :
    RenOK f ρv ρc m (AbortEnv.restrict A m) Γ Δ (f m) (AbortEnv.restrict A' (f m)) Γ' Δ' where
  reloc := h.reloc.restrict hm
  abort := by
    intro l t mb hA hl
    obtain ⟨hA, -⟩ := AbortEnv.lookup_restrict_some hA
    obtain ⟨hmb, hn, mb', h1, h2⟩ := h.abort l t mb hA (hm.subset hl)
    have hmb' : mb <:+ m := by
      rcases List.suffix_or_suffix_of_suffix hmb hm with h | h
      · exact h
      · exact absurd (h.subset hl) hn
    refine ⟨hmb', hn, mb', ?_, h2⟩
    rw [AbortEnv.lookup_restrict (h.reloc.mem hm _ hl (by intro k hk; cases hk))]; exact h1
  vals := fun i t m' hi hm' => h.vals i t m' hi (hm'.trans hm)
  comps := fun i sc q hi hm' => h.comps i sc q hi (hm'.trans hm)
  plain := h.plain

theorem enterValues_lookup {s : Scope} {vs : List VTy} {Γ : ValueContext} {i : Nat} {t : VTy}
    {m : Scope} (h : (enterValues s vs Γ)[i]? = some (t, m)) :
    (i < vs.length ∧ m = .call 0 :: Scope.shift s ∧ vs[i]? = some t) ∨
    (vs.length ≤ i ∧ ∃ m0, Γ[i - vs.length]? = some (t, m0) ∧ m = Scope.shift m0) := by
  unfold enterValues at h
  by_cases hn : i < vs.length
  · rw [List.getElem?_append_left (by simpa using hn), List.getElem?_map] at h
    cases hx : vs[i]? with
    | none => simp [hx] at h
    | some x =>
      simp only [hx, Option.map_some, Option.some.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl⟩ := h
      exact .inl ⟨hn, rfl, rfl⟩
  · rw [List.getElem?_append_right (by simp; omega), List.length_map, List.getElem?_map] at h
    cases hx : Γ[i - vs.length]? with
    | none => simp [hx] at h
    | some x =>
      obtain ⟨t0, m0⟩ := x
      simp only [hx, Option.map_some, Option.some.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl⟩ := h
      exact .inr ⟨by omega, m0, rfl, rfl⟩

theorem enterContext_lookup {s : Scope} {cs : List CTy} {Δ : ComputationContext} {i : Nat}
    {sc : Scope} {q : CTy} (h : (enterContext s cs Δ)[i]? = some (sc, q)) :
    (i < cs.length ∧ sc = .call 0 :: Scope.shift s ∧ cs[i]? = some q) ∨
    (cs.length ≤ i ∧ ∃ sc0, Δ[i - cs.length]? = some (sc0, q) ∧ sc = Scope.shift sc0) := by
  unfold enterContext at h
  by_cases hn : i < cs.length
  · rw [List.getElem?_append_left (by simpa using hn), List.getElem?_map] at h
    cases hx : cs[i]? with
    | none => simp [hx] at h
    | some x =>
      simp only [hx, Option.map_some, Option.some.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl⟩ := h
      exact .inl ⟨hn, rfl, rfl⟩
  · rw [List.getElem?_append_right (by simp; omega), List.length_map, List.getElem?_map] at h
    cases hx : Δ[i - cs.length]? with
    | none => simp [hx] at h
    | some x =>
      obtain ⟨sc0, q0⟩ := x
      simp only [hx, Option.map_some, Option.some.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl⟩ := h
      exact .inr ⟨by omega, sc0, rfl, rfl⟩

theorem enterValues_param {s : Scope} {vs : List VTy} {Γ : ValueContext} {i : Nat} {t : VTy}
    (h : vs[i]? = some t) : (enterValues s vs Γ)[i]? = some (t, .call 0 :: Scope.shift s) := by
  have hn : i < vs.length := (List.getElem?_eq_some_iff.mp h).1
  unfold enterValues
  rw [List.getElem?_append_left (by simpa using hn), List.getElem?_map, h]; rfl

theorem enterValues_outer {s : Scope} {vs : List VTy} {Γ : ValueContext} {j : Nat} {t : VTy}
    {m : Scope} (h : Γ[j]? = some (t, m)) :
    (enterValues s vs Γ)[vs.length + j]? = some (t, Scope.shift m) := by
  unfold enterValues
  rw [List.getElem?_append_right (by simp), List.length_map, Nat.add_sub_cancel_left,
    List.getElem?_map, h]; rfl

theorem enterContext_param {s : Scope} {cs : List CTy} {Δ : ComputationContext} {i : Nat} {c : CTy}
    (h : cs[i]? = some c) : (enterContext s cs Δ)[i]? = some (.call 0 :: Scope.shift s, c) := by
  have hn : i < cs.length := (List.getElem?_eq_some_iff.mp h).1
  unfold enterContext
  rw [List.getElem?_append_left (by simpa using hn), List.getElem?_map, h]; rfl

theorem enterContext_outer {s : Scope} {cs : List CTy} {Δ : ComputationContext} {j : Nat}
    {sc : Scope} {q : CTy} (h : Δ[j]? = some (sc, q)) :
    (enterContext s cs Δ)[cs.length + j]? = some (Scope.shift sc, q) := by
  unfold enterContext
  rw [List.getElem?_append_right (by simp), List.length_map, Nat.add_sub_cancel_left,
    List.getElem?_map, h]; rfl

/- Entering a call opened in the scope. -/
theorem RenOK.fn (h : RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ') (vs : List VTy) (cs : List CTy) :
    RenOK (liftLoc f s s') (upRen vs.length ρv) (upRen cs.length ρc)
      (.call 0 :: Scope.shift s) (shiftAbortEnv A) (enterValues s vs Γ) (enterContext s cs Δ)
      (.call 0 :: Scope.shift s') (shiftAbortEnv A') (enterValues s' vs Γ') (enterContext s' cs Δ') where
  reloc := h.reloc.lift
  abort := by
    intro l t mb hA hl
    rw [shiftAbortEnv_lookup] at hA
    cases hA0 : A.lookup l with
    | none => rw [hA0] at hA; cases hA
    | some e =>
      obtain ⟨t0, mb0⟩ := e
      rw [hA0] at hA; cases hA
      obtain ⟨hmb, hn, mb', h1, h2⟩ := h.abort l t0 mb0 hA0 (abort_mem_shift hl)
      refine ⟨(Scope.shift_suffix hmb).trans (List.suffix_cons _ _),
        fun hm => hn ((Scope.mem_shift_noncall (by intro k hk; cases hk)).mp hm),
        Scope.shift mb', by rw [shiftAbortEnv_lookup, h1]; rfl, ?_⟩
      rw [liftLoc_shift]; exact h2.imp_left Scope.shift_suffix
  vals := by
    intro i t m hi hm
    rcases enterValues_lookup hi with ⟨hn, rfl, hv⟩ | ⟨hn, m0, hg, rfl⟩
    · simp only [upRen, Core.upRen, hn, ↓reduceIte]
      rw [liftLoc_top]; exact enterValues_param hv
    · have hn' : ¬ i < vs.length := by omega
      simp only [upRen, Core.upRen, hn', ↓reduceIte]
      rw [liftLoc_shift]
      exact enterValues_outer (h.vals _ _ _ hg (shift_suffix_call hm))
  comps := by
    intro i sc q hi hm
    rcases enterContext_lookup hi with ⟨hn, rfl, hc⟩ | ⟨hn, sc0, hd, rfl⟩
    · simp only [upRen, Core.upRen, hn, ↓reduceIte]
      rw [liftLoc_top]; exact enterContext_param hc
    · have hn' : ¬ i < cs.length := by omega
      simp only [upRen, Core.upRen, hn', ↓reduceIte]
      rw [liftLoc_shift]
      exact enterContext_outer (h.comps _ _ _ hd (shift_suffix_call hm))
  plain := by
    intro i t m hi hp
    rcases enterValues_lookup hi with ⟨hn, rfl, hv⟩ | ⟨hn, m0, hg, rfl⟩
    · simp only [upRen, Core.upRen, hn, ↓reduceIte]
      exact ⟨_, enterValues_param hv⟩
    · have hn' : ¬ i < vs.length := by omega
      simp only [upRen, Core.upRen, hn', ↓reduceIte]
      obtain ⟨m1, hm1⟩ := h.plain _ _ _ hg hp
      exact ⟨_, enterValues_outer hm1⟩

theorem RenOK.cons (h : RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ') (t : VTy) (m : Scope) :
    RenOK f (upRen 1 ρv) ρc s A ((t, m) :: Γ) Δ s' A' ((t, f m) :: Γ') Δ' :=
  h.append [(t, m)] [(t, f m)] rfl (by
    intro i t' m' hi _
    cases i with
    | zero => simp at hi ⊢; exact ⟨hi.1, by rw [← hi.2]⟩
    | succ i => simp at hi) (by
    intro i t' m' hi
    cases i with
    | zero => simp at hi ⊢; exact hi.1
    | succ i => simp at hi)

theorem RenOK.append_map' (h : RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ') (ts : List VTy) (m m' : Scope)
    (hm : ts ≠ [] → f m = m') :
    RenOK f (upRen ts.length ρv) ρc s A (ts.map (·, m) ++ Γ) Δ s' A' (ts.map (·, m') ++ Γ') Δ' := by
  by_cases hts : ts = []
  · subst hts; simp only [List.map_nil, List.nil_append, List.length_nil, upRen_zero]; exact h
  · exact h.append_map ts m m' fun _ => hm hts

/- Labels of the variables' localities: a fresh boundary avoids them. -/
def ctxLabels (Γ : ValueContext) (Δ : ComputationContext) : List Nat :=
  Γ.flatMap (fun e => Scope.labels e.2) ++ Δ.flatMap (fun e => Scope.labels e.1)

theorem front_fresh {front s m : Scope} {l : Nat} (hf : ∀ r ∈ front, l ∈ Resource.labels r)
    (hm : m <:+ front ++ s) (hl : l ∉ Scope.labels m) : m <:+ s := by
  refine Classical.byContradiction fun hn => ?_
  obtain ⟨t, ht, hne, rfl⟩ := suffix_front_split hm hn
  obtain ⟨r, hr⟩ := List.exists_mem_of_ne_nil t hne
  exact hl (List.mem_flatMap.mpr ⟨r, List.mem_append_left _ hr, hf r (ht.subset hr)⟩)

theorem ctx_front_vals {Γ : ValueContext} {Δ : ComputationContext} {front s : Scope} {l : Nat}
    (hf : ∀ r ∈ front, l ∈ Resource.labels r) (hl : l ∉ ctxLabels Γ Δ) :
    ∀ (i : Nat) t m, Γ[i]? = some (t, m) → m <:+ front ++ s → m <:+ s :=
  fun _ t m hi hm => front_fresh hf hm fun hlm =>
    hl (List.mem_append_left _ (List.mem_flatMap.mpr ⟨(t, m), List.mem_of_getElem? hi, hlm⟩))

theorem ctx_front_comps {Γ : ValueContext} {Δ : ComputationContext} {front s : Scope} {l : Nat}
    (hf : ∀ r ∈ front, l ∈ Resource.labels r) (hl : l ∉ ctxLabels Γ Δ) :
    ∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → sc <:+ front ++ s → sc <:+ s :=
  fun _ sc q hi hm => front_fresh hf hm fun hlm =>
    hl (List.mem_append_right _ (List.mem_flatMap.mpr ⟨(sc, q), List.mem_of_getElem? hi, hlm⟩))

theorem capScope_labels (l : Nat) (ns : List (String × String)) :
    ∀ r ∈ capScope l ns, l ∈ Resource.labels r := by
  intro r hr
  simp only [capScope, capRefs, Effects.capRefs, List.map_map, List.mem_map] at hr
  obtain ⟨_, _, rfl⟩ := hr
  simp [Resource.labels, Effects.CapRef.labels]

theorem capScope_no_abort (l k : Nat) (ns : List (String × String)) :
    Resource.abort k ∉ capScope l ns := by
  simp [capScope, capRefs, Effects.capRefs]

theorem capScope_ne_nil {l : Nat} {ns : List (String × String)} (h : capTypes l ns ≠ []) :
    capScope l ns ≠ [] := by
  simp only [capTypes, ne_eq, List.map_eq_nil_iff] at h
  simpa [capScope, capRefs, Effects.capRefs] using h

theorem capTypes_length (l : Nat) (ns : List (String × String)) : (capTypes l ns).length = ns.length := by
  simp [capTypes]

theorem refScope_noncall {refs : EffectSet} {r : Resource} (h : r ∈ refScope refs) :
    ∀ k, r ≠ .call k := by
  simp only [refScope, List.mem_map] at h
  obtain ⟨_, _, rfl⟩ := h
  intro k hk; cases hk

theorem resumptionScope_caps {s s' : Scope}
    (h : ∀ c, Resource.capability c ∈ s → Resource.capability c ∈ s') :
    ∀ c, Resource.capability c ∈ ResumptionScope s → Resource.capability c ∈ ResumptionScope s' := by
  intro c hc
  simp only [ResumptionScope, List.mem_filter] at hc ⊢
  exact ⟨h c hc.1, hc.2⟩


/-! Renaming preserves the shape of case lists, clause lists, and bundles. -/

theorem Fields.fst_rename (ρv ρc : Nat → Nat) (fs : List (String × Comp)) :
    (Fields.rename ρv ρc fs).map Prod.fst = fs.map Prod.fst := by
  induction fs with
  | nil => rfl
  | cons f fs ih => obtain ⟨t, b⟩ := f; simp [Fields.rename, ih]

theorem Cases.mem_rename {ρv ρc : Nat → Nat} {bs : List (Pat × Comp)} (h : (p, b) ∈ bs) :
    (p, b.rename (upRen p.arity ρv) (upRen 0 ρc)) ∈ Cases.rename ρv ρc bs := by
  induction bs with
  | nil => cases h
  | cons pb bs ih =>
    obtain ⟨p0, b0⟩ := pb
    simp only [Cases.rename]
    rcases List.mem_cons.mp h with he | h
    · cases he; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (ih h)

theorem Exhaustive.rename (h : Exhaustive t bs) (ρv ρc : Nat → Nat) :
    Exhaustive t (Cases.rename ρv ρc bs) := by
  intro w hw
  obtain ⟨p, b, caps, hm, hmatch⟩ := h w hw
  exact ⟨p, _, caps, Cases.mem_rename hm, hmatch⟩

theorem Clauses.mem_rename {ρv ρc : Nat → Nat} {cs : List Clause}
    (h : Clause.mk a op ts b' ∈ Clauses.rename ρv ρc cs) :
    ∃ b, Clause.mk a op ts b ∈ cs ∧ b' = b.rename (upRen ts.length ρv) (upRen 0 ρc) := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    simp only [Clauses.rename] at h
    rcases List.mem_cons.mp h with he | h
    · simp only [Clause.mk.injEq] at he
      obtain ⟨rfl, rfl, rfl, rfl⟩ := he
      exact ⟨b0, List.mem_cons_self, rfl⟩
    · obtain ⟨b, hm, h2⟩ := ih h
      exact ⟨b, List.mem_cons_of_mem _ hm, h2⟩

theorem Clauses.mem_rename_of {ρv ρc : Nat → Nat} {cs : List Clause}
    (h : Clause.mk a op ts b ∈ cs) :
    Clause.mk a op ts (b.rename (upRen ts.length ρv) (upRen 0 ρc)) ∈ Clauses.rename ρv ρc cs := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    simp only [Clauses.rename]
    rcases List.mem_cons.mp h with he | h
    · cases he; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (ih h)

theorem Clauses.keys_rename (ρv ρc : Nat → Nat) (cs : List Clause) :
    Clauses.keys (Clauses.rename ρv ρc cs) = Clauses.keys cs := by
  induction cs with
  | nil => rfl
  | cons c cs ih =>
    obtain ⟨a, op, ts, b⟩ := c
    simp_all [Clauses.rename, Clauses.keys, Clause.key]

theorem Clauses.frameFree_mem {cs : List Clause} (h : Clauses.FrameFree cs)
    (hm : Clause.mk a op ts b ∈ cs) : Unified.FrameFree b := by
  induction cs with
  | nil => cases hm
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    rcases List.mem_cons.mp hm with he | hm
    · cases he; exact h.1
    · exact ih h.2 hm

theorem operation_unique (hsig : sig.WellFormed) (h : OperationAt sig cap op o)
    (h' : OperationAt sig cap op o') : o = o' := by
  obtain ⟨d, hd, hn, ho, hop⟩ := h
  obtain ⟨d', hd', hn', ho', hop'⟩ := h'
  have he := Core.named_unique Capability.name hsig.1 hd hd' (hn.trans hn'.symm)
  subst d'
  exact Core.named_unique Operation.name (hsig.2.2 d hd).1 ho ho' (hop.trans hop'.symm)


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
    (motive_8 := fun _ _ _ _ _ _ _ _ _ _ _ => True) (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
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

theorem AbortEnv.restrict_nil (A : AbortEnv) : AbortEnv.restrict A [] = [] := by
  simp [AbortEnv.restrict]

/- A global value transports to any scope. -/
theorem ValTy.of_global (h : ValTy sig [] [] Γ Δ v t []) : ValTy sig s A Γ Δ v t [] :=
  ValTy.transport h s A List.nil_suffix fun n hn => by
    rw [List.suffix_nil.mp hn, AbortEnv.restrict_nil, AbortEnv.restrict_nil]

/-! The relocation theorem. -/

mutual
theorem ValTy.ren : ValTy sig s A Γ Δ v t m → v.FrameFree → RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ' →
    ValTy sig s' A' Γ' Δ' (v.rename ρv ρc) t (f m)
  | .var hi hm hw, _, h => .var (h.vals _ _ _ hi hm) (h.reloc.suf hm) (VWF.caps (h.reloc.capsAt hm) hw)
  | .tag, _, h => by rw [h.reloc.nil]; exact .tag
  | .cap hc hm, _, h => .cap (h.reloc.mem hm _ hc (by intro k hk; cases hk)) (h.reloc.suf hm)
  | .tuple hv, ff, h => .tuple (ValsTy.ren hv ff h)
  | .thunk hm hw hb, ff, h =>
    .thunk (h.reloc.suf hm) (CWF.caps (h.reloc.capsAt hm) hw)
      (.effects (CompTy.ren hb ff (h.restrict hm)) (h.reloc.capabilities hm))
  | .roll hw hv, ff, h =>
    .roll (VWF.caps (h.reloc.capsAt hv.locality) hw) (ValTy.ren hv ff h)
  | .unroll hv hw hwu, ff, h =>
    .unroll (ValTy.ren hv ff h) (VWF.caps (h.reloc.capsAt hv.locality) hw)
      (VWF.caps (h.reloc.capsAt hv.locality) hwu)
  | .sub hv hs hw hmm hm', ff, h =>
    .sub (ValTy.ren hv ff h) hs (VWF.caps (h.reloc.capsAt hm') hw) (h.reloc.mono hmm hm')
      (h.reloc.suf hm')
  | .plainVar hi hp hw, _, h => by
    obtain ⟨m', hm'⟩ := h.plain _ _ _ hi hp
    rw [h.reloc.nil]; exact .plainVar hm' hp hw
theorem ValsTy.ren : ValsTy sig s A Γ Δ vs ts m → Vals.FrameFree vs →
    RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ' → ValsTy sig s' A' Γ' Δ' (Vals.rename ρv ρc vs) ts (f m)
  | .nil, _, h => by rw [h.reloc.nil]; exact .nil
  | .cons hv hs hm, ff, h =>
    .cons (ValTy.ren hv ff.1 h) (ValsTy.ren hs ff.2 h) (h.reloc.mono hm hv.locality)
theorem CompTy.ren : CompTy sig s A Γ Δ es c r m → FrameFree c → RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ' →
    CompTy sig s' A' Γ' Δ' es (c.rename ρv ρc) r (f m)
  | .var hd hsc he hw, _, h =>
    .var (h.comps _ _ _ hd hsc) (h.reloc.suf hsc) he (CWF.caps (h.reloc.capsAt hsc) hw)
  | .ret hv, ff, h => .ret (ValTy.ren hv ff h)
  | .letE hc hb, ff, h => by
    have hb' := CompTy.ren hb ff.2 (h.cons _ _)
    simp only [Comp.rename, upRen_zero]
    exact .letE (CompTy.ren hc ff.1 h) hb'
  | .force hv, ff, h => .force (ValTy.ren hv ff h)
  | .fn hms hw hb hm', ff, h => by
    have hb' := CompTy.ren hb ff ((h.restrict hms).fn _ _)
    refine .fn (h.reloc.suf hms) (CWF.caps (h.reloc.capsAt hms) hw) hb' ?_
    obtain ⟨m0, hm0, rfl⟩ := Scope.suffix_shift hm'
    rw [liftLoc_shift]; exact Scope.shift_suffix (h.reloc.mono hm0 hms)
  | .app hf he hv hc, ff, h =>
    .app (CompTy.ren hf ff.1 h) he (ValsTy.ren hv ff.2.1 h) (CompsTy.ren hc ff.2.2 h)
  | .global hf hr hv hi hw, ff, h =>
    .global hf hr (ValsTy.ren hv ff h) (fun x hx => h.reloc.memS (hi x hx) (refScope_noncall hx))
      (CWF.caps (h.reloc.capsAt hv.locality) hw)
  | .bundle hf hn, ff, h => .bundle (FieldsTy.ren hf ff h) (by rw [Fields.fst_rename]; exact hn)
  | .bundleApp hc hm, ff, h => .bundleApp (CompTy.ren hc ff h) hm
  | .matchE hv he hc hw, ff, h =>
    .matchE (ValTy.ren hv ff.1 h) (he.rename _ _) (CasesTy.ren hc ff.2 h)
      (CWF.caps (h.reloc.capsAt (CompTy.matchE hv he hc hw).locality) hw)
  | .dup hv hb, ff, h => by
    have hb' := CompTy.ren hb ff.2 (h.cons _ _)
    simp only [Comp.rename, upRen_zero]
    exact .dup (ValTy.ren hv ff.1 h) hb'
  | .drop hv, ff, h => by rw [h.reloc.nil]; exact .drop (ValTy.ren hv ff h)
  | .handler hms hw hn hc, ff, h =>
    .handler (h.reloc.suf hms) (VWF.caps (h.reloc.capsAt hms) hw) hn
      (ClausesTy.ren hc ff (h.restrict hms))
  | @CompTy.withE _ m r k s A Γ Δ es L hw hn hms hb, ff, h => by
    simp only [Comp.rename]
    refine .withE (L ++ ctxLabels Γ Δ) (VWF.caps (h.reloc.capsAt hms) hw)
      (by rw [Block.names_rename]; exact hn) (h.reloc.suf hms) ?_
    intro l hL hl
    have hL1 : l ∉ L := fun hm => hL (List.mem_append_left _ hm)
    have hL2 : l ∉ ctxLabels Γ Δ := fun hm => hL (List.mem_append_right _ hm)
    have hl0 : l ∉ Scope.labels s := fun hm => hl (h.reloc.labels _ hm)
    exact BlockTy.ren (hb l hL1 hl0) rfl ff hms
      (fun i t n hi => .inr fun hn => hL2 (List.mem_append_left _
        (List.mem_flatMap.mpr ⟨(t, n), List.mem_of_getElem? hi, hn⟩)))
      (fun i sc q hi hn => hL2 (List.mem_append_right _
        (List.mem_flatMap.mpr ⟨(sc, q), List.mem_of_getElem? hi, hn⟩))) h
  | .abortAt ha hl hv hmv, ff, h => by
    obtain ⟨hmb, _, mb', h1, h2⟩ := h.abort _ _ _ ha hl
    rw [h.reloc.nil]
    have hv' := ValTy.ren hv ff h
    rcases h2 with h2 | hp
    · exact .abortAt h1 (h.reloc.memS hl (by intro k hk; cases hk)) hv' ((h.reloc.mono hmv hmb).trans h2)
    · exact .abortAt h1 (h.reloc.memS hl (by intro k hk; cases hk))
        (ValTy.of_global (ValTy.global hv' hp)) List.nil_suffix
  | .perform hv ho hvs hw, ff, h =>
    .perform (ValTy.ren hv ff.1 h) ho (ValsTy.ren hvs ff.2 h)
      (VWF.caps (resumptionScope_caps h.reloc.caps) hw)
  | .frame _ _ _ _ _ _, ff, _ => ff.elim
  | .sub hc hs hw hmm hm', ff, h =>
    .sub (CompTy.ren hc ff h) hs (CWF.caps (h.reloc.capsAt hm') hw) (h.reloc.mono hmm hm')
      (h.reloc.suf hm')
  | .effects hc he, ff, h => .effects (CompTy.ren hc ff h) he
  | .plain hc hp, ff, h => by rw [h.reloc.nil]; exact .plain (CompTy.ren hc ff h) hp
  | .botGlobal hc, ff, h => by rw [h.reloc.nil]; exact .botGlobal (CompTy.ren hc ff h)
  | .performBot hv hvs, ff, h => by
    rw [h.reloc.nil]; exact .performBot (ValTy.ren hv ff.1 h) (ValsTy.ren hvs ff.2 h)
  | .globalBot hf hv hl ht hb, ff, h => by
    rw [h.reloc.nil]; exact .globalBot hf (ValsTy.ren hv ff h) hl ht hb
theorem CompsTy.ren : CompsTy sig s A Γ Δ cs rs m → Comps.FrameFree cs →
    RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ' → CompsTy sig s' A' Γ' Δ' (Comps.rename ρv ρc cs) rs (f m)
  | .nil, _, h => by rw [h.reloc.nil]; exact .nil
  | .cons hc hs hm, ff, h =>
    .cons (CompTy.ren hc ff.1 h) (CompsTy.ren hs ff.2 h) (h.reloc.mono hm hc.locality)
theorem FieldsTy.ren : FieldsTy sig s A Γ Δ es fs ts m → Fields.FrameFree fs →
    RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ' → FieldsTy sig s' A' Γ' Δ' es (Fields.rename ρv ρc fs) ts (f m)
  | .nil, _, h => by rw [h.reloc.nil]; exact .nil
  | .cons hc hs hm, ff, h =>
    .cons (CompTy.ren hc ff.1 h) (FieldsTy.ren hs ff.2 h) (h.reloc.mono hm hc.locality)
theorem CasesTy.ren : CasesTy sig s A Γ Δ es t mv bs r m → Cases.FrameFree bs →
    RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ' →
    CasesTy sig s' A' Γ' Δ' es t (f mv) (Cases.rename ρv ρc bs) r (f m)
  | .nil, _, h => by rw [h.reloc.nil]; exact .nil
  | @CasesTy.cons _ pat _ _ t mv _ _ _ b _ _ _ _ hp hb hs hm, ff, h => by
    have hb' := CompTy.ren hb ff.1 (h.append_map (patternBindings pat t) mv (f mv) fun _ => rfl)
    rw [patternBindings_length] at hb'
    simp only [Cases.rename, upRen_zero]
    exact .cons hp hb' (CasesTy.ren hs ff.2 h) (h.reloc.mono hm hb.locality)
theorem ClausesTy.ren : ClausesTy sig s A Γ Δ es r cs caps → Clauses.FrameFree cs →
    RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ' →
    ClausesTy sig s' A' Γ' Δ' es r (Clauses.rename ρv ρc cs) caps
  | .mk L loc declared sound complete hloc bodies keys, ff, h => by
    refine .mk (L ++ ctxLabels Γ Δ) (fun cap op => f (loc cap op)) declared ?_ ?_
      (fun cap op => h.reloc.suf (hloc cap op)) ?_ (by rw [Clauses.keys_rename]; exact keys)
    · intro cap op ts b hm
      obtain ⟨b0, hm0, rfl⟩ := Clauses.mem_rename hm
      exact sound _ _ _ _ hm0
    · intro cap hc op o ho
      obtain ⟨b, hb⟩ := complete cap hc op o ho
      exact ⟨_, Clauses.mem_rename_of hb⟩
    · intro cap op o b hc ho hm l hL hl
      obtain ⟨b0, hm0, rfl⟩ := Clauses.mem_rename hm
      have hL1 : l ∉ L := fun hm => hL (List.mem_append_left _ hm)
      have hL2 : l ∉ ctxLabels Γ Δ := fun hm => hL (List.mem_append_right _ hm)
      have hl0 : l ∉ Scope.labels s := fun hm => hl (h.reloc.labels _ hm)
      have hf : ∀ x ∈ [Resource.abort l], l ∈ Resource.labels x := by
        intro x hx; simp at hx; subst hx; simp [Resource.labels]
      have hren := (h.clause l r hl0 (ctx_front_vals (front := [.abort l]) hf hL2)
        (ctx_front_comps (front := [.abort l]) hf hL2)).append_map' o.params (.abort l :: s)
        (.abort l :: s') (fun _ => frontLoc_split (t := [.abort l]) (List.cons_ne_nil _ _))
      have := CompTy.ren (bodies cap op o b0 hc ho hm0 l hL1 hl0)
        ((Comp.frameFree_labelAbort b0 l).mpr (Clauses.frameFree_mem ff hm0)) hren
      rw [frontLoc_of_suffix (hloc cap op), ← Comp.labelAbort_rename] at this
      simpa only [upRen_zero] using this
/- A block's boundary label `l` names only the capabilities the block binds; variables of
the outer context avoid it. -/
theorem BlockTy.ren : BlockTy sig top s A Γ Δ es l r m k → top = [] → Block.FrameFree k → m <:+ s →
    (∀ (i : Nat) t n, Γ[i]? = some (t, n) → n <:+ s ∨ l ∉ Scope.labels n) →
    (∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → l ∉ Scope.labels sc) →
    RenOK f ρv ρc s A Γ Δ s' A' Γ' Δ' →
    BlockTy sig [] s' A' Γ' Δ' es l r (f m) (k.rename ρv ρc)
  | .body hb, ht, ff, _, _, _, h => .body (CompTy.ren hb ff (by subst ht; exact h))
  | @BlockTy.bind _ _ s A Γ Δ es h0 r mh m l ns k hh hmh hfit hb, ht, ff, hms, hΓ, hΔ, h => by
    have hf := capScope_labels l ns
    have hren := (h.front (capScope l ns) (fun k => capScope_no_abort l k _)
      (fun i t n hi hn => (hΓ i t n hi).elim id fun hl => front_fresh hf hn hl)
      (fun i sc q hi hn => front_fresh hf hn (hΔ i sc q hi))).append_map' (capTypes l ns)
      (capScope l ns ++ s) (capScope l ns ++ s') (fun hne => frontLoc_split (capScope_ne_nil hne))
    have hrest := BlockTy.ren hb ht ff.2 (hms.trans (List.suffix_append _ _)) (by
      intro i t n hi
      rw [List.getElem?_append] at hi
      split at hi
      · rw [List.getElem?_map] at hi
        cases hx : (capTypes l ns)[i]? with
        | none => simp [hx] at hi
        | some x => simp only [hx, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
                    exact .inl (hi.2 ▸ List.suffix_refl _)
      · exact (hΓ _ t n hi).imp (fun h => h.trans (List.suffix_append _ _)) id) hΔ hren
    rw [frontLoc_of_suffix hms, capTypes_length] at hrest
    simp only [Block.rename, upRen_zero]
    exact .bind (CompTy.ren hh ff.1 (by subst ht; exact h)) (h.reloc.suf hmh)
      (hfit.imp (fun x => h.reloc.mono x hms) id) hrest
end

end Lumo.Soundness.Unified
