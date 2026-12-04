import Lumo.Soundness.UnifiedPreservation

set_option linter.unusedSimpArgs false

/-! Preservation of `with` destructuring: the block body and handler clauses are checked
for all fresh boundaries, and a label swap moves them to the boundary the step chose. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem swap_fixed_scope_res {s : Scope} (ha : la ∉ Scope.labels s) (hb : lb ∉ Scope.labels s) :
    ∀ r ∈ s, Resource.remap (swapRef la lb) (swapLabel la lb) r = r := fun r hr =>
  Resource.remap_swap_fixed (fun h => ha (List.mem_flatMap.mpr ⟨r, hr, h⟩))
    (fun h => hb (List.mem_flatMap.mpr ⟨r, hr, h⟩))

theorem VTy.swap_fixed_of (hw : VWF s [] t) (ha : la ∉ Scope.labels s) (hb : lb ∉ Scope.labels s) :
    t.remap (swapRef la lb) (swapLabel la lb) = t :=
  VWF.remap_fixed _ _ hw (swap_fixed_scope_res ha hb)

theorem AbortEnv.swap_fixed (hA : ∀ k t, (k, t) ∈ A → Resource.abort k ∈ s ∧ VWF s [] t)
    (ha : la ∉ Scope.labels s) (hb : lb ∉ Scope.labels s) :
    AbortEnv.remap (swapRef la lb) (swapLabel la lb) A = A := by
  apply map_fixed'
  intro e he
  obtain ⟨k, t⟩ := e
  obtain ⟨hk, hw⟩ := hA k t he
  have hkl := abort_mem_labels hk
  simp only [VTy.swap_fixed_of hw ha hb, Prod.mk.injEq, and_true]
  exact swapLabel_of_ne (fun h => ha (h ▸ hkl)) (fun h => hb (h ▸ hkl))

theorem effects_swap_fixed_of {es : EffectSet} (hes : ∀ c ∈ es, Resource.capability c ∈ s)
    (ha : la ∉ Scope.labels s) (hb : lb ∉ Scope.labels s) : es.map (swapRef la lb) = es := by
  apply effects_swap_fixed <;> intro h <;> obtain ⟨c, hc, hl⟩ := List.mem_flatMap.mp h
  · exact ha (List.mem_flatMap.mpr ⟨_, hes c hc, hl⟩)
  · exact hb (List.mem_flatMap.mpr ⟨_, hes c hc, hl⟩)

theorem swapLabel_left (a b : Nat) : swapLabel a b a = b := by simp [swapLabel]

/- Installed clauses come from a handler binding and cover each of its slots. -/
theorem installClause_mem (h : Clause.mk a op ts b ∈ installClause l ns (.mk cap op0 ts0 b0)) :
    (a, cap) ∈ ns ∧ op = op0 ∧ ts = ts0 ∧ b = b0.labelAbort l := by
  simp only [installClause, List.mem_filterMap] at h
  obtain ⟨⟨a', c⟩, hm, he⟩ := h
  by_cases hc : c = cap
  · subst hc; simp only [↓reduceIte, Option.some.injEq, Clause.mk.injEq] at he
    obtain ⟨rfl, rfl, rfl, rfl⟩ := he
    exact ⟨hm, rfl, rfl, rfl⟩
  · simp [hc] at he

theorem install_origin (h : Clause.mk a op ts b ∈ install l ns cs) :
    ∃ cap b0, (a, cap) ∈ ns ∧ Clause.mk cap op ts b0 ∈ cs ∧ b = b0.labelAbort l := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    rcases List.mem_append.mp h with h | h
    · obtain ⟨cap, op0, ts0, b0⟩ := c
      obtain ⟨hn, rfl, rfl, rfl⟩ := installClause_mem h
      exact ⟨cap, b0, hn, List.mem_cons_self, rfl⟩
    · obtain ⟨cap, b0, hn, hm, he⟩ := ih h
      exact ⟨cap, b0, hn, List.mem_cons_of_mem _ hm, he⟩

theorem install_has (hn : (a, cap) ∈ ns) (hc : Clause.mk cap op ts b ∈ cs) :
    Clause.mk a op ts (b.labelAbort l) ∈ install l ns cs := by
  induction cs with
  | nil => cases hc
  | cons c cs ih =>
    rcases List.mem_cons.mp hc with rfl | hc
    · refine List.mem_append_left _ (List.mem_filterMap.mpr ⟨(a, cap), hn, ?_⟩)
      simp
    · exact List.mem_append_right _ (ih hc)

theorem ready_origin (hr : Ready l bs cs) (hm : Clause.mk a op ts b ∈ cs) :
    ∃ ns t hcs cap b0, Binding.mk ns (.handler t hcs) ∈ bs ∧ (a, cap) ∈ ns ∧
      Clause.mk cap op ts b0 ∈ hcs ∧ b = b0.labelAbort l := by
  induction hr with
  | nil => cases hm
  | cons _ ih =>
    rcases List.mem_append.mp hm with hm | hm
    · obtain ⟨cap, b0, hn, hc, he⟩ := install_origin hm
      exact ⟨_, _, _, cap, b0, List.mem_cons_self, hn, hc, he⟩
    · obtain ⟨ns, t, hcs, cap, b0, hb, hn, hc, he⟩ := ih hm
      exact ⟨ns, t, hcs, cap, b0, List.mem_cons_of_mem _ hb, hn, hc, he⟩

theorem bindings_mem (h : BlockHandlersIndependent sig s A Γ Δ es r bs) (hm : Binding.mk ns c ∈ bs) :
    CompTy sig s A Γ Δ es c (.handler r (ns.map Prod.snd)) := by
  induction bs with
  | nil => cases hm
  | cons x xs ih =>
    cases h with
    | cons hh hb =>
      rcases List.mem_cons.mp hm with he | hm
      · cases he; exact hh
      · exact ih hb hm

theorem names_binding_mem (h : Binding.mk ns c ∈ bs) : Included ns (Bindings.names bs) := by
  induction bs with
  | nil => cases h
  | cons x xs ih =>
    rcases List.mem_cons.mp h with he | h
    · cases he; exact fun _ hm => List.mem_append_left _ hm
    · exact fun _ hm => List.mem_append_right _ (ih h _ hm)

theorem labels_binding_mem (h : Binding.mk ns c ∈ bs) : Included c.labels (Bindings.labels bs) := by
  induction bs with
  | nil => cases h
  | cons x xs ih =>
    obtain ⟨ns0, c0⟩ := x
    rcases List.mem_cons.mp h with he | h
    · cases he; exact fun _ hm => List.mem_append_left _ hm
    · exact fun _ hm => List.mem_append_right _ (ih h _ hm)

theorem labels_clause_mem (h : Clause.mk a op ts b ∈ cs) : Included b.labels (Clauses.labels cs) := by
  induction cs with
  | nil => cases h
  | cons x xs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := x
    rcases List.mem_cons.mp h with he | h
    · cases he; exact fun _ hm => List.mem_append_left _ (List.mem_append_right _ hm)
    · exact fun _ hm => List.mem_append_right _ (ih h _ hm)

theorem bindings_frameFree_mem (ff : Bindings.FrameFree bs) (hm : Binding.mk ns c ∈ bs) : Unified.FrameFree c := by
  induction bs with
  | nil => cases hm
  | cons x xs ih =>
    obtain ⟨ns0, c0⟩ := x
    rcases List.mem_cons.mp hm with he | hm
    · cases he; exact ff.1
    · exact ih ff.2 hm

theorem ready_frameFree (hr : Ready l bs cs) (hok : Bindings.RuntimeOK bs) : Bindings.FrameFree bs := by
  induction hr with
  | nil => trivial
  | cons _ ih => exact ⟨hok.1, ih hok.2⟩

theorem capValues_typed_in (l : Nat) : ∀ (ns : List (String × String)), Included (capScope l ns) S →
    ValsTy sig S A Γ Δ (capValues l ns) (capTypes l ns)
  | [], _ => .nil
  | (a, c) :: ns, h => by
    refine .cons (.cap (h _ (by simp [capScope, capRefs, Effects.capRefs]))) (capValues_typed_in l ns ?_)
    intro x hx
    apply h
    simp only [capScope, capRefs, Effects.capRefs, List.map_cons]
    exact List.mem_cons_of_mem _ (by simpa [capScope, capRefs, Effects.capRefs] using hx)

theorem capValues_typed (l : Nat) (ns : List (String × String)) (s : Scope) :
    ValsTy sig (capScope l ns ++ s) A Γ Δ (capValues l ns) (capTypes l ns) :=
  capValues_typed_in l ns (fun _ h => List.mem_append_left _ h)

theorem capValues_frameFree (l : Nat) : ∀ ns : List (String × String), Vals.FrameFree (capValues l ns)
  | [] => trivial
  | (_, _) :: ns => ⟨trivial, capValues_frameFree l ns⟩

theorem Scope.remap_cons' (g : CapRef → CapRef) (f : Nat → Nat) (r : Resource) (s : Scope) :
    Scope.remap g f (r :: s) = Resource.remap g f r :: Scope.remap g f s := rfl

theorem AbortEnv.remap_cons' (g : CapRef → CapRef) (f : Nat → Nat) (l : Nat) (t : VTy) (A : AbortEnv) :
    AbortEnv.remap g f ((l, t) :: A) = (f l, t.remap g f) :: AbortEnv.remap g f A := rfl

theorem clause_labels_in (hbind : Binding.mk ns (.handler t hcs) ∈ bs) (hc : Clause.mk cap op ts b0 ∈ hcs) :
    Included b0.labels (Bindings.labels bs) := fun x hx =>
  labels_binding_mem hbind x (show x ∈ t.labels ++ Clauses.labels hcs from List.mem_append_right _ (labels_clause_mem hc x hx))

theorem ready_complete (hr : Ready l bs cs) (hh : BlockHandlersIndependent sig s A Γ Δ es r bs)
    (hn : (a, cap) ∈ Bindings.names bs) (ho : OperationAt sig cap op o) :
    ∃ b, Clause.mk a op o.params b ∈ cs := by
  induction hr with
  | nil => cases hn
  | cons _ ih =>
    cases hh with
    | cons hhandler hh =>
      rcases List.mem_append.mp hn with hn | hn
      · obtain ⟨rfl, _, _, hc⟩ := handler_inv hhandler
        cases hc with
        | mk L _ _ complete _ _ =>
          obtain ⟨b, hb⟩ := complete cap (List.mem_map.mpr ⟨(a, cap), hn, rfl⟩) op o ho
          exact ⟨_, List.mem_append_left _ (install_has hn hb)⟩
      · obtain ⟨b, hb⟩ := ih hh hn
        exact ⟨b, List.mem_append_right _ hb⟩

theorem Clauses.mem_keys {cs : List Clause} {k : String × String} :
    k ∈ Clauses.keys cs ↔ ∃ a op ts b, Clause.mk a op ts b ∈ cs ∧ k = (a, op) := by
  unfold Clauses.keys
  constructor
  · intro h
    obtain ⟨c, hc, rfl⟩ := List.mem_map.mp h
    obtain ⟨a, op, ts, b⟩ := c
    exact ⟨a, op, ts, b, hc, rfl⟩
  · rintro ⟨a, op, ts, b, hc, rfl⟩
    exact List.mem_map.mpr ⟨_, hc, rfl⟩

theorem Clauses.keys_append (xs ys : List Clause) :
    Clauses.keys (xs ++ ys) = Clauses.keys xs ++ Clauses.keys ys := List.map_append

theorem installClause_keys_nodup (l : Nat) (cap op : String) (ts : List VTy) (b : Comp) :
    ∀ ns : List (String × String), (ns.map Prod.fst).Nodup →
      (Clauses.keys (installClause l ns (.mk cap op ts b))).Nodup
  | [], _ => List.nodup_nil
  | (a0, c0) :: ns, hn => by
    have hn' := (List.nodup_cons.mp hn)
    have ih := installClause_keys_nodup l cap op ts b ns hn'.2
    by_cases hc : c0 = cap
    · subst hc
      have : installClause l ((a0, c0) :: ns) (.mk c0 op ts b) =
          .mk a0 op ts (b.labelAbort l) :: installClause l ns (.mk c0 op ts b) := by
        simp [installClause, List.filterMap_cons]
      rw [this]
      refine List.nodup_cons.mpr ⟨?_, ih⟩
      intro hm
      obtain ⟨a, op', ts', b', hm, he⟩ := Clauses.mem_keys.mp hm
      simp only [Clause.key, Prod.mk.injEq] at he
      obtain ⟨rfl, rfl⟩ := he
      obtain ⟨hns, _⟩ := installClause_mem hm
      exact hn'.1 (List.mem_map.mpr ⟨_, hns, rfl⟩)
    · have : installClause l ((a0, c0) :: ns) (.mk cap op ts b) = installClause l ns (.mk cap op ts b) := by
        simp [installClause, List.filterMap_cons, hc]
      rw [this]; exact ih

theorem install_keys_nodup (l : Nat) (ns : List (String × String)) (hn : (ns.map Prod.fst).Nodup) :
    ∀ cs : List Clause, (Clauses.keys cs).Nodup → (Clauses.keys (install l ns cs)).Nodup
  | [], _ => List.nodup_nil
  | c :: cs, hk => by
    obtain ⟨cap, op, ts, b⟩ := c
    have hk' := List.nodup_cons.mp hk
    simp only [install, Clauses.keys_append]
    refine List.nodup_append.mpr ⟨installClause_keys_nodup l cap op ts b ns hn,
      install_keys_nodup l ns hn cs hk'.2, ?_⟩
    intro k1 h1 k2 h2 he
    subst he
    obtain ⟨a, op1, _, _, hm1, rfl⟩ := Clauses.mem_keys.mp h1
    obtain ⟨hns1, rfl, _, _⟩ := installClause_mem hm1
    obtain ⟨a2, op2, _, _, hm2, he2⟩ := Clauses.mem_keys.mp h2
    simp only [Prod.mk.injEq] at he2
    obtain ⟨rfl, rfl⟩ := he2
    obtain ⟨cap2, b2, hns2, hc2, _⟩ := install_origin hm2
    have := Core.pair_unique hn hns1 hns2
    subst this
    exact hk'.1 (Clauses.mem_keys.mpr ⟨_, _, _, _, hc2, rfl⟩)

theorem ready_keys_nodup (hr : Ready l bs cs) (hh : BlockHandlersIndependent sig s A Γ Δ es r bs)
    (hn : ((Bindings.names bs).map Prod.fst).Nodup) : (Clauses.keys cs).Nodup := by
  induction hr with
  | nil => exact List.nodup_nil
  | @cons bs rest ns t hcs _ ih =>
    cases hh with
    | cons hhandler hh =>
      simp only [Bindings.names, Binding.names, List.map_append] at hn
      have hn' := List.nodup_append.mp hn
      obtain ⟨_, _, _, hc⟩ := handler_inv hhandler
      cases hc with
      | mk _ _ _ _ _ keys =>
        rw [Clauses.keys_append]
        refine List.nodup_append.mpr ⟨install_keys_nodup l ns hn'.1 hcs keys, ih hh hn'.2.1, ?_⟩
        intro k1 h1 k2 h2 he
        subst he
        obtain ⟨a, op, _, _, hm1, rfl⟩ := Clauses.mem_keys.mp h1
        obtain ⟨cap, _, hns, _, _⟩ := install_origin hm1
        obtain ⟨a2, op2, _, _, hm2, he2⟩ := Clauses.mem_keys.mp h2
        simp only [Prod.mk.injEq] at he2
        obtain ⟨rfl, rfl⟩ := he2
        obtain ⟨ns2, _, _, cap2, _, hbind, hns2, _, _⟩ := ready_origin (by assumption) hm2
        exact hn'.2.2 _ (List.mem_map.mpr ⟨_, hns, rfl⟩) _
          (List.mem_map.mpr ⟨_, names_binding_mem hbind _ hns2, rfl⟩) rfl

set_option linter.unusedSectionVars false in
section
variable {p : Program} (hp : p.WellTyped)
include hp

theorem preserve_destructure (h : CompTy p.signature s A [] [] es (.withE bs b) r)
    (hok : RuntimeOK (.withE bs b)) (hinv : RunInv s A es) (hls : l ∉ Scope.labels s)
    (hfr : Fresh l (.withE bs b)) (hr : Ready l bs cs) :
    CompTy p.signature s A [] [] es
      (.frame l (Bindings.names bs) cs (instantiate b (capValues l (Bindings.names bs)) [])) r := by
  obtain ⟨q, ⟨t, L, rfl, hwt, hn, hh, hb⟩, hw⟩ := expose h
  have hsig := hp.1
  have hcl := hp.formed.closed
  have hst := hp.formed.stable
  have hes : ∀ c ∈ es, Resource.capability c ∈ s := fun c hc => (hinv.1 c).mp hc
  have hlb : l ∉ b.labels := fun h => hfr (List.mem_append_right _ h)
  have hlbs : l ∉ Bindings.labels bs := fun h => hfr (List.mem_append_left _ h)
  have hbff := ready_frameFree hr hok.1
  -- the block body, moved from a fresh boundary to `l`
  obtain ⟨l', hl'⟩ := fresh_exists (L ++ Scope.labels s ++ b.labels ++ [l])
  simp only [List.mem_append, List.mem_singleton, not_or] at hl'
  obtain ⟨⟨⟨hl'L, hl's⟩, hl'b⟩, hl'l⟩ := hl'
  have hb1 := CompTy.remap (swap_remapOK l' l) hsig (hst _ _) (hb l' hl'L hl's) hok.2 (swap_capOK _ _ _)
  simp only [Scope.remap_append, capScope_remap (swap_remapOK l' l), swapLabel_left,
    Scope.remap_swap_fixed hl's hls, AbortEnv.swap_fixed hinv.2 hl's hls, List.map_append,
    capTypes_remap (swap_remapOK l' l), capRefs_remap (swap_remapOK l' l), effects_swap_fixed_of hes hl's hls,
    Comp.swap_fixed b l' l hl'b hlb, CTy.remap, VTy.swap_fixed_of hwt hl's hls, List.map_nil] at hb1
  have hinst := CompTy.instantiate_vals hsig hcl hb1 hok.2 (capValues_typed l _ s) (capValues_frameFree l _)
  have hbody := CompTy.weaken (s' := .abort l :: (capScope l (Bindings.names bs) ++ s)) (A' := (l, t) :: A)
    hsig hcl hinst (instantiate_frameFree hok.2 (capValues_frameFree l _) trivial)
    (fun _ hx => List.mem_cons_of_mem _ hx) (by
      intro k u hk hkm
      rcases List.mem_append.mp hkm with hkm | hkm
      · simp [capScope] at hkm
      · rwa [frame_lookup hls hkm])
  -- the handler clauses, each moved from its own fresh boundary to `l`
  refine hw.cast (.frame hls hwt hn (.intro (fun a cap hm op o ho => ready_complete hr hh hm ho) ?_ ?_ (ready_keys_nodup hr hh hn)) hbody)
  · intro a op ts b' hm
    obtain ⟨ns, t', hcs, cap, b0, hbind, hname, hclause, _⟩ := ready_origin hr hm
    obtain ⟨rfl, _, _, hc⟩ := handler_inv (bindings_mem hh hbind)
    cases hc with
    | mk L2 _ sound _ _ _ =>
      obtain ⟨_, o, ho, he⟩ := sound cap op ts b0 hclause
      exact ⟨cap, o, names_binding_mem hbind _ hname, ho, he⟩
  · intro a cap op o b' hname ho hm
    obtain ⟨ns, t', hcs, cap0, b0, hbind, hname0, hclause, rfl⟩ := ready_origin hr hm
    have := Core.pair_unique hn (names_binding_mem hbind _ hname0) hname
    subst this
    obtain ⟨rfl, _, _, hc⟩ := handler_inv (bindings_mem hh hbind)
    cases hc with
    | mk L2 _ sound _ bodies _ =>
      obtain ⟨hcap, o0, ho0, _⟩ := sound cap0 op _ b0 hclause
      have := operation_unique hsig ho0 ho
      subst this
      have hlb0 : l ∉ b0.labels := fun h => hlbs (clause_labels_in hbind hclause _ h)
      have hb0ff : Unified.FrameFree b0 := Clauses.frameFree_mem (bindings_frameFree_mem hbff hbind) hclause
      obtain ⟨l2, hl2⟩ := fresh_exists (L2 ++ Scope.labels s ++ b0.labels ++ [l])
      simp only [List.mem_append, List.mem_singleton, not_or] at hl2
      obtain ⟨⟨⟨hl2L, hl2s⟩, hl2b⟩, hl2l⟩ := hl2
      have hc2 := CompTy.remap (swap_remapOK l2 l) hsig (hst _ _) (bodies cap0 op o0 b0 hcap ho hclause l2 hl2L hl2s)
        ((Comp.frameFree_labelAbort b0 l2).mpr hb0ff) (swap_capOK _ _ _)
      have hop := operation_closed hsig ho
      simp only [Scope.remap_cons', Resource.remap, swapLabel_left, Scope.remap_swap_fixed hl2s hls,
        AbortEnv.remap_cons', VTy.swap_fixed_of hwt hl2s hls, AbortEnv.swap_fixed hinv.2 hl2s hls,
        List.map_append, List.map_nil, ← VTys.remap_eq_map, VTys.remap_closed _ _ hop.1,
        effects_swap_fixed_of hes hl2s hls, Comp.remap_labelAbort, Comp.swap_fixed b0 l2 l hl2b hlb0,
        CTy.remap, VTy.remap_closed _ _ hop.2] at hc2
      refine .effects (CompTy.weaken hsig hcl hc2 ((Comp.frameFree_labelAbort b0 l).mpr hb0ff) ?_
        (fun _ _ h _ => h)) (fun _ hx => List.mem_append_right _ hx)
      intro x hx
      rcases List.mem_cons.mp hx with rfl | hx
      · exact List.mem_cons_self
      · exact List.mem_cons_of_mem _ (List.mem_append_right _ hx)
end

end Lumo.Soundness.Unified
