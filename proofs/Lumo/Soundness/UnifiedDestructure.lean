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
    t.remap (swapRef la lb) = t :=
  VWF.remap_fixed _ (swapLabel la lb) hw (swap_fixed_scope_res ha hb)

theorem AbortEnv.swap_fixed (hA : ∀ k t mb, (k, (t, mb)) ∈ A → Resource.abort k ∈ s ∧ mb <:+ s ∧ VWF mb [] t)
    (ha : la ∉ Scope.labels s) (hb : lb ∉ Scope.labels s) :
    AbortEnv.remap (swapRef la lb) (swapLabel la lb) A = A := by
  apply map_fixed'
  intro e he
  obtain ⟨k, t, mb⟩ := e
  obtain ⟨hk, hmb, hw⟩ := hA k t mb he
  have hkl := abort_mem_labels hk
  have ha' : la ∉ Scope.labels mb := fun h => ha (labels_of_suffix hmb h)
  have hb' : lb ∉ Scope.labels mb := fun h => hb (labels_of_suffix hmb h)
  simp only [VTy.swap_fixed_of hw ha' hb', Scope.remap_swap_fixed ha' hb', Prod.mk.injEq, and_true]
  exact swapLabel_of_ne (fun h => ha (h ▸ hkl)) (fun h => hb (h ▸ hkl))

theorem RunInv.entries (h : RunInv s A es) :
    ∀ k t mb, (k, (t, mb)) ∈ A → Resource.abort k ∈ s ∧ mb <:+ s ∧ VWF mb [] t :=
  fun k t mb he => let ⟨h1, h2, _, h4⟩ := h.2 k t mb he; ⟨h1, h2, h4⟩

/- Two clauses with the same key in a key-unique list are the same clause. -/
theorem Clauses.key_unique {cs : List Clause} (hk : (Clauses.keys cs).Nodup)
    (h1 : Clause.mk a op ts b ∈ cs) (h2 : Clause.mk a op ts' b' ∈ cs) : ts' = ts ∧ b' = b := by
  induction cs with
  | nil => cases h1
  | cons c cs ih =>
    simp only [Clauses.keys, List.map_cons, List.nodup_cons] at hk
    have hmem : ∀ {ts b}, Clause.mk a op ts b ∈ cs → (a, op) ∈ List.map Clause.key cs :=
      fun h => List.mem_map.mpr ⟨_, h, rfl⟩
    rcases List.mem_cons.mp h1 with e1 | m1 <;> rcases List.mem_cons.mp h2 with e2 | m2
    · subst e1; cases e2; exact ⟨rfl, rfl⟩
    · subst e1; exact absurd (hmem m2) hk.1
    · subst e2; exact absurd (hmem m1) hk.1
    · exact ih hk.2 m1 m2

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

theorem bindings_mem (h : BlockHandlersIndependent sig s A Γ Δ es r m bs) (hm : Binding.mk ns c ∈ bs) :
    ∃ mh, CompTy sig s A Γ Δ es c (.handler r (ns.map Prod.snd)) mh ∧ mh <:+ m := by
  induction bs with
  | nil => cases hm
  | cons x xs ih =>
    cases h with
    | cons hh hmh hb =>
      rcases List.mem_cons.mp hm with he | hm
      · cases he; exact ⟨_, hh, hmh⟩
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

/- The capability values of a block, each at the block's scope `S`. -/
theorem capValues_typed (l : Nat) (S : Scope) : ∀ (ns : List (String × String)),
    (∀ x ∈ capScope l ns, x ∈ S) →
    ∃ m, ValsTy sig S A Γ Δ (capValues l ns) (capTypes l ns) m ∧ m <:+ S
  | [], _ => ⟨_, .nil, List.nil_suffix⟩
  | (a, c) :: ns, h => by
    obtain ⟨m, hv, hm⟩ := capValues_typed l S ns fun x hx => h x (by
      simp only [capScope, capRefs, Effects.capRefs, List.map_cons]
      exact List.mem_cons_of_mem _ (by simpa [capScope, capRefs, Effects.capRefs] using hx))
    exact ⟨S, .cons (.cap (h _ (by simp [capScope, capRefs, Effects.capRefs])) (List.suffix_refl _)) hv hm,
      List.suffix_refl _⟩

theorem capValues_frameFree (l : Nat) : ∀ ns : List (String × String), Vals.FrameFree (capValues l ns)
  | [] => trivial
  | (_, _) :: ns => ⟨trivial, capValues_frameFree l ns⟩

theorem Scope.remap_cons' (g : CapRef → CapRef) (f : Nat → Nat) (r : Resource) (s : Scope) :
    Scope.remap g f (r :: s) = Resource.remap g f r :: Scope.remap g f s := rfl

theorem AbortEnv.remap_cons' (g : CapRef → CapRef) (f : Nat → Nat) (l : Nat) (t : VTy) (m : Scope)
    (A : AbortEnv) :
    AbortEnv.remap g f ((l, (t, m)) :: A) = (f l, (t.remap g, Scope.remap g f m)) :: AbortEnv.remap g f A := rfl

theorem clause_labels_in (hbind : Binding.mk ns (.handler t hcs) ∈ bs) (hc : Clause.mk cap op ts b0 ∈ hcs) :
    Included b0.labels (Bindings.labels bs) := fun x hx =>
  labels_binding_mem hbind x (show x ∈ t.labels ++ Clauses.labels hcs from List.mem_append_right _ (labels_clause_mem hc x hx))

theorem ready_complete (hr : Ready l bs cs) (hh : BlockHandlersIndependent sig s A Γ Δ es r m bs)
    (hn : (a, cap) ∈ Bindings.names bs) (ho : OperationAt sig cap op o) :
    ∃ b, Clause.mk a op o.params b ∈ cs := by
  induction hr with
  | nil => cases hn
  | cons _ ih =>
    cases hh with
    | cons hhandler _ hh =>
      rcases List.mem_append.mp hn with hn | hn
      · obtain ⟨rfl, _, _, _, _, _, hc⟩ := handler_inv hhandler
        cases hc with
        | mk L _ _ _ complete _ _ _ =>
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

theorem ready_keys_nodup (hr : Ready l bs cs) (hh : BlockHandlersIndependent sig s A Γ Δ es r m bs)
    (hn : ((Bindings.names bs).map Prod.fst).Nodup) : (Clauses.keys cs).Nodup := by
  induction hr with
  | nil => exact List.nodup_nil
  | @cons bs rest ns t hcs _ ih =>
    cases hh with
    | cons hhandler _ hh =>
      simp only [Bindings.names, Binding.names, List.map_append] at hn
      have hn' := List.nodup_append.mp hn
      obtain ⟨_, _, _, _, _, _, hc⟩ := handler_inv hhandler
      cases hc with
      | mk _ _ _ _ _ _ _ keys =>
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

/- The block becomes a frame at the step's boundary `l`. The body is checked at every
fresh boundary; a label swap moves it to `l`. Each installed clause runs in the scope of
the handler it came from, inside the block's locality. -/
theorem preserve_destructure (h : CompTy p.signature s A [] [] es (.withE bs b) r m)
    (hok : RuntimeOK (.withE bs b)) (hinv : RunInv s A es) (hls : l ∉ Scope.labels s)
    (hfr : Fresh l (.withE bs b)) (hr : Ready l bs cs) :
    CompTy p.signature s A [] [] es
      (.frame l (Bindings.names bs) cs (instantiate b (capValues l (Bindings.names bs)) [])) r m := by
  obtain ⟨q, mq, ⟨t, L, rfl, hwt, hn, hh, hms, hb⟩, hw⟩ := expose h
  have hst := hp.formed.stable
  have hes : ∀ c ∈ es, Resource.capability c ∈ s := fun c hc => (hinv.1 c).mp hc
  have hlb : l ∉ b.labels := fun h => hfr (List.mem_append_right _ h)
  have hlbs : l ∉ Bindings.labels bs := fun h => hfr (List.mem_append_left _ h)
  have hbff := ready_frameFree hr hok.1
  have hlmq : l ∉ Scope.labels mq := fun h => hls (labels_of_suffix hms h)
  -- the block body, moved from a fresh boundary to `l`
  obtain ⟨l', hl'⟩ := fresh_exists (L ++ Scope.labels s ++ b.labels ++ [l])
  simp only [List.mem_append, List.mem_singleton, not_or] at hl'
  obtain ⟨⟨⟨hl'L, hl's⟩, hl'b⟩, hl'l⟩ := hl'
  have hl'mq : l' ∉ Scope.labels mq := fun h => hl's (labels_of_suffix hms h)
  have hb1 := CompTy.remap (swap_remapOK l' l) hp.1 (hst _) (hb l' hl'L hl's) hok.2 (swap_capOK _ _ _)
  simp only [ValueContext.remap_append_map, Scope.remap_append, capScope_remap (swap_remapOK l' l),
    swapLabel_left, Scope.remap_swap_fixed hl's hls, Scope.remap_swap_fixed hl'mq hlmq,
    AbortEnv.swap_fixed hinv.entries hl's hls, capTypes_remap (swap_remapOK l' l), List.map_append,
    capRefs_remap (swap_remapOK l' l), effects_swap_fixed_of hes hl's hls, Comp.swap_fixed b l' l hl'b hlb,
    CTy.remap, VTy.swap_fixed_of hwt hl'mq hlmq] at hb1
  simp only [ValueContext.remap, ComputationContext.remap, List.map_nil] at hb1
  have hwfS : AbortEnv.WF (capScope l (Bindings.names bs) ++ s) A :=
    hinv.wf.front fun k => capScope_no_abort l k _
  obtain ⟨mv, hcv, hmv⟩ := capValues_typed (sig := p.signature) (A := A) (Γ := []) (Δ := []) l
    (capScope l (Bindings.names bs) ++ s) (Bindings.names bs) (fun _ h => List.mem_append_left _ h)
  have hinst := CompTy.instantiate_vals hwfS (List.suffix_refl _) hb1 hok.2 hcv hmv
    (capValues_frameFree l _)
  have hbody := CompTy.extend hinst (instantiate_frameFree hok.2 (capValues_frameFree l _) trivial)
    (List.suffix_cons (Resource.abort l) _) (A' := (l, (t, mq)) :: A) (by
      intro k u mb hA hk
      obtain ⟨h1, h2⟩ := hwfS k u mb hA hk
      have hks : Resource.abort k ∈ s := by
        rcases List.mem_append.mp hk with hk | hk
        · exact absurd hk (capScope_no_abort l k _)
        · exact hk
      exact ⟨h1, h2, by rw [frame_lookup hls hks]; exact hA⟩)
  -- the installed clauses: each runs in the scope of the handler it came from
  have hkeys := ready_keys_nodup hr hh hn
  have hex : ∀ a op, ∃ sc lc : Scope, sc <:+ mq ∧ lc <:+ sc ∧
      ∀ cap o b', (a, cap) ∈ Bindings.names bs → OperationAt p.signature cap op o →
        Clause.mk a op o.params b' ∈ cs →
        CompTy p.signature (.abort l :: sc) ((l, (t, sc)) :: AbortEnv.restrict A sc)
          (o.params.map (·, .abort l :: sc) ++ []) [] (capRefs l (Bindings.names bs) ++ es) b'
          (.ret o.result) lc := by
    intro a op
    by_cases hc : ∃ ts b', Clause.mk a op ts b' ∈ cs
    · obtain ⟨ts, b', hm⟩ := hc
      obtain ⟨ns, t', hcs, cap0, b0, hbind, hname0, hclause, rfl⟩ := ready_origin hr hm
      obtain ⟨mb, hhb, hmb⟩ := bindings_mem hh hbind
      obtain ⟨rfl, mh, hmh, hmhs, _, _, hc⟩ := handler_inv hhb
      cases hc with
      | mk L2 loc2 _ sound _ hloc2 bodies _ =>
        obtain ⟨hcap, o0, ho0, rfl⟩ := sound cap0 op _ b0 hclause
        refine ⟨mh, loc2 cap0 op, hmh.trans hmb, hloc2 cap0 op, ?_⟩
        intro cap o b'' hname ho hm'
        obtain ⟨_, rfl⟩ := Clauses.key_unique hkeys hm hm'
        have := Core.pair_unique hn hname (names_binding_mem hbind _ hname0)
        subst this
        have := operation_unique hp.1 ho0 ho
        subst this
        have hlb0 : l ∉ b0.labels := fun h => hlbs (clause_labels_in hbind hclause _ h)
        have hb0ff : Unified.FrameFree b0 :=
          Clauses.frameFree_mem (bindings_frameFree_mem hbff hbind) hclause
        have hmhl : l ∉ Scope.labels mh := fun h => hls (labels_of_suffix hmhs h)
        obtain ⟨l2, hl2⟩ := fresh_exists (L2 ++ Scope.labels s ++ b0.labels ++ [l])
        simp only [List.mem_append, List.mem_singleton, not_or] at hl2
        obtain ⟨⟨⟨hl2L, hl2s⟩, hl2b⟩, hl2l⟩ := hl2
        have hl2mh : l2 ∉ Scope.labels mh := fun h => hl2s (labels_of_suffix hmhs h)
        have hloc : loc2 cap op <:+ s := (hloc2 cap op).trans hmhs
        have hl2loc : l2 ∉ Scope.labels (loc2 cap op) := fun h => hl2s (labels_of_suffix hloc h)
        have hlloc : l ∉ Scope.labels (loc2 cap op) := fun h => hls (labels_of_suffix hloc h)
        have hc2 := CompTy.remap (swap_remapOK l2 l) hp.1 (hst _)
          (bodies cap op o0 b0 hcap ho0 hclause l2 hl2L hl2mh)
          ((Comp.frameFree_labelAbort b0 l2).mpr hb0ff) (swap_capOK _ _ _)
        have hop := operation_closed hp.1 ho0
        have hAf := AbortEnv.swap_fixed (A := AbortEnv.restrict A mh) (fun k u mb he =>
          hinv.entries k u mb (AbortEnv.mem_restrict.mp he).1) hl2s hls
        simp only [ValueContext.remap_append_map, Scope.remap_cons', Resource.remap, swapLabel_left,
          Scope.remap_swap_fixed hl2mh hmhl, Scope.remap_swap_fixed hl2loc hlloc, AbortEnv.remap_cons',
          hAf, ← VTys.remap_eq_map, VTys.remap_closed _ hop.1, effects_swap_fixed_of hes hl2s hls,
          Comp.remap_labelAbort, Comp.swap_fixed b0 l2 l hl2b hlb0, CTy.remap,
          VTy.remap_closed _ hop.2] at hc2
        simp only [ValueContext.remap, ComputationContext.remap, List.map_nil] at hc2
        rw [VTy.swap_fixed_of hwt (fun h => hl2s (labels_of_suffix hms h)) hlmq] at hc2
        exact .effects hc2 (fun _ hx => List.mem_append_right _ hx)
    · exact ⟨[], [], List.nil_suffix, List.nil_suffix, fun cap o b' _ _ hm' => absurd ⟨_, _, hm'⟩ hc⟩
  refine hw.cast (.frame hls hwt hn (.intro (fun a op => Classical.choose (hex a op))
    (fun a op => Classical.choose (Classical.choose_spec (hex a op)))
    (fun a cap hm op o ho => ready_complete hr hh hm ho) ?_
    (fun a op => (Classical.choose_spec (Classical.choose_spec (hex a op))).1) hms
    (fun a op => (Classical.choose_spec (Classical.choose_spec (hex a op))).2.1)
    (fun a cap op o b' hname ho hm => (Classical.choose_spec (Classical.choose_spec (hex a op))).2.2
      cap o b' hname ho hm) hkeys) hms hbody)
  intro a op ts b' hm
  obtain ⟨ns, t', hcs, cap, b0, hbind, hname, hclause, _⟩ := ready_origin hr hm
  obtain ⟨mb, hhb, _⟩ := bindings_mem hh hbind
  obtain ⟨rfl, _, _, _, _, _, hc⟩ := handler_inv hhb
  cases hc with
  | mk L2 _ _ sound _ _ _ _ =>
    obtain ⟨_, o, ho, he⟩ := sound cap op ts b0 hclause
    exact ⟨cap, o, names_binding_mem hbind _ hname, ho, he⟩
end

end Lumo.Soundness.Unified
