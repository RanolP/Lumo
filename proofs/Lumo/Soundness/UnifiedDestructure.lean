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

/- The capability values of a block, each at the block's capability scope `T`. -/
theorem capValues_typed (l : Nat) {S T : Scope} (hT : T <:+ S) : ∀ (ns : List (String × String)),
    (∀ x ∈ capScope l ns, x ∈ T) →
    ∃ m, ValsTy sig S A Γ Δ (capValues l ns) (capTypes l ns) m ∧ m <:+ T
  | [], _ => ⟨_, .nil, List.nil_suffix⟩
  | (a, c) :: ns, h => by
    obtain ⟨m, hv, hm⟩ := capValues_typed l hT ns fun x hx => h x (by
      simp only [capScope, capRefs, Effects.capRefs, List.map_cons]
      exact List.mem_cons_of_mem _ (by simpa [capScope, capRefs, Effects.capRefs] using hx))
    exact ⟨T, .cons (.cap (h _ (by simp [capScope, capRefs, Effects.capRefs])) hT) hv hm,
      List.suffix_refl _⟩

theorem capValues_frameFree (l : Nat) : ∀ ns : List (String × String), Vals.FrameFree (capValues l ns)
  | [] => trivial
  | (_, _) :: ns => ⟨trivial, capValues_frameFree l ns⟩

theorem Scope.remap_cons' (g : CapRef → CapRef) (f : Nat → Nat) (r : Resource) (s : Scope) :
    Scope.remap g f (r :: s) = Resource.remap g f r :: Scope.remap g f s := rfl

theorem AbortEnv.remap_cons' (g : CapRef → CapRef) (f : Nat → Nat) (l : Nat) (t : VTy) (m : Scope)
    (A : AbortEnv) :
    AbortEnv.remap g f ((l, (t, m)) :: A) = (f l, (t.remap g, Scope.remap g f m)) :: AbortEnv.remap g f A := rfl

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

/-! Abort boundaries. A term names an abort boundary only by `abortAt` or a running
frame; capability values carry their block's label without naming its boundary. -/

mutual
def Val.aborts : Val → List Nat
  | .var _ | .tag _ | .cap _ _ _ => []
  | .tuple vs => Vals.aborts vs
  | .thunk c => c.aborts
  | .roll _ _ v | .unroll v => v.aborts
def Vals.aborts : List Val → List Nat
  | [] => []
  | v :: vs => v.aborts ++ Vals.aborts vs
def Comp.aborts : Comp → List Nat
  | .var _ => []
  | .ret v | .force v | .abort v | .drop v => v.aborts
  | .abortAt k v => k :: v.aborts
  | .letE c b => c.aborts ++ b.aborts
  | .fn _ _ _ b => b.aborts
  | .app f vs cs => f.aborts ++ Vals.aborts vs ++ Comps.aborts cs
  | .global _ caps => Vals.aborts caps
  | .bundle fs => Fields.aborts fs
  | .bundleApp c _ => c.aborts
  | .matchE v bs => v.aborts ++ Cases.aborts bs
  | .dup v b => v.aborts ++ b.aborts
  | .handler _ cs => Clauses.aborts cs
  | .withE k => Block.aborts k
  | .perform c _ vs => c.aborts ++ Vals.aborts vs
  | .frame k _ cs b => k :: (Clauses.aborts cs ++ Block.aborts b)
def Comps.aborts : List Comp → List Nat
  | [] => []
  | c :: cs => c.aborts ++ Comps.aborts cs
def Fields.aborts : List (String × Comp) → List Nat
  | [] => []
  | (_, c) :: fs => c.aborts ++ Fields.aborts fs
def Cases.aborts : List (Pat × Comp) → List Nat
  | [] => []
  | (_, c) :: cs => c.aborts ++ Cases.aborts cs
def Clauses.aborts : List Clause → List Nat
  | [] => []
  | .mk _ _ _ b :: cs => b.aborts ++ Clauses.aborts cs
def Block.aborts : Block → List Nat
  | .body b => b.aborts
  | .bind _ h k => h.aborts ++ k.aborts
end

mutual
theorem VTy.remap_id : ∀ x : VTy, VTy.remap (fun c => c) x = x
  | .tag _ | .bot_v | .var _ | .cap _ => by simp only [VTy.remap]
  | .tuple ts => by simp only [VTy.remap, VTys.remap_id ts]
  | .union a b => by simp only [VTy.remap, VTy.remap_id a, VTy.remap_id b]
  | .mu x t => by simp only [VTy.remap, VTy.remap_id t]
  | .thunk r => by simp only [VTy.remap, CTy.remap_id r]
theorem VTys.remap_id : ∀ x : List VTy, VTys.remap (fun c => c) x = x
  | [] => by simp only [VTys.remap]
  | t :: ts => by simp only [VTys.remap, VTy.remap_id t, VTys.remap_id ts]
theorem CTy.remap_id : ∀ x : CTy, CTy.remap (fun c => c) x = x
  | .ret t => by simp only [CTy.remap, VTy.remap_id t]
  | .fn es vs cs r => by simp only [CTy.remap, List.map_id', VTys.remap_id vs, CTys.remap_id cs, CTy.remap_id r]
  | .bundle fs => by simp only [CTy.remap, TypeFields.remap_id fs]
  | .handler r caps => by simp only [CTy.remap, VTy.remap_id r]
  | .bot_c => by simp only [CTy.remap]
theorem CTys.remap_id : ∀ x : List CTy, CTys.remap (fun c => c) x = x
  | [] => by simp only [CTys.remap]
  | r :: rs => by simp only [CTys.remap, CTy.remap_id r, CTys.remap_id rs]
theorem TypeFields.remap_id : ∀ x : List (String × CTy), TypeFields.remap (fun c => c) x = x
  | [] => by simp only [TypeFields.remap]
  | (t, r) :: fs => by simp only [TypeFields.remap, CTy.remap_id r, TypeFields.remap_id fs]
end

/- Swapping two abort boundaries fixes a term that names neither. -/
mutual
theorem Val.abortSwap_fixed : ∀ x : Val, ∀ (la lb : Nat), la ∉ Val.aborts x → lb ∉ Val.aborts x → Val.remap (fun c => c) (swapLabel la lb) x = x
  | .var i => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id']
  | .tag t => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id']
  | .tuple vs => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Vals.abortSwap_fixed vs]
  | .thunk b => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Comp.abortSwap_fixed b]
  | .roll x t w => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Val.abortSwap_fixed w]
  | .unroll w => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Val.abortSwap_fixed w]
  | .cap k n t => by intro la lb ha hb; simp_all [capLabel, Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id']
theorem Vals.abortSwap_fixed : ∀ x : List Val, ∀ (la lb : Nat), la ∉ Vals.aborts x → lb ∉ Vals.aborts x → Vals.remap (fun c => c) (swapLabel la lb) x = x
  | [] => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id']
  | w :: ws => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Val.abortSwap_fixed w, Vals.abortSwap_fixed ws]
theorem Comp.abortSwap_fixed : ∀ x : Comp, ∀ (la lb : Nat), la ∉ Comp.aborts x → lb ∉ Comp.aborts x → Comp.remap (fun c => c) (swapLabel la lb) x = x
  | .var i => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id']
  | .ret w => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Val.abortSwap_fixed w]
  | .letE c b => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Comp.abortSwap_fixed c, Comp.abortSwap_fixed b]
  | .force w => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Val.abortSwap_fixed w]
  | .fn es ts rs b => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Comp.abortSwap_fixed b]
  | .app f ws ds => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Comp.abortSwap_fixed f, Vals.abortSwap_fixed ws, Comps.abortSwap_fixed ds]
  | .global n gs => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Vals.abortSwap_fixed gs]
  | .bundle fs => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Fields.abortSwap_fixed fs]
  | .bundleApp b t => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Comp.abortSwap_fixed b]
  | .matchE w bs => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Val.abortSwap_fixed w, Cases.abortSwap_fixed bs]
  | .dup w b => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Val.abortSwap_fixed w, Comp.abortSwap_fixed b]
  | .drop w => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Val.abortSwap_fixed w]
  | .handler r cs => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Clauses.abortSwap_fixed cs]
  | .withE bs => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Block.abortSwap_fixed bs]
  | .perform w op ws => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Val.abortSwap_fixed w, Vals.abortSwap_fixed ws]
  | .abort w => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Val.abortSwap_fixed w]
  | .abortAt k w => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Val.abortSwap_fixed w]
  | .frame k ns cs b => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Clauses.abortSwap_fixed cs, Block.abortSwap_fixed b]
theorem Comps.abortSwap_fixed : ∀ x : List Comp, ∀ (la lb : Nat), la ∉ Comps.aborts x → lb ∉ Comps.aborts x → Comps.remap (fun c => c) (swapLabel la lb) x = x
  | [] => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id']
  | b :: bs => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Comp.abortSwap_fixed b, Comps.abortSwap_fixed bs]
theorem Fields.abortSwap_fixed : ∀ x : List (String × Comp), ∀ (la lb : Nat), la ∉ Fields.aborts x → lb ∉ Fields.aborts x → Fields.remap (fun c => c) (swapLabel la lb) x = x
  | [] => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id']
  | (t, b) :: fs => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Comp.abortSwap_fixed b, Fields.abortSwap_fixed fs]
theorem Cases.abortSwap_fixed : ∀ x : List (Pat × Comp), ∀ (la lb : Nat), la ∉ Cases.aborts x → lb ∉ Cases.aborts x → Cases.remap (fun c => c) (swapLabel la lb) x = x
  | [] => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id']
  | (p, b) :: bs => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Comp.abortSwap_fixed b, Cases.abortSwap_fixed bs]
theorem Clauses.abortSwap_fixed : ∀ x : List Clause, ∀ (la lb : Nat), la ∉ Clauses.aborts x → lb ∉ Clauses.aborts x → Clauses.remap (fun c => c) (swapLabel la lb) x = x
  | [] => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id']
  | .mk n op ts b :: cs => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Comp.abortSwap_fixed b, Clauses.abortSwap_fixed cs]
theorem Block.abortSwap_fixed : ∀ x : Block, ∀ (la lb : Nat), la ∉ Block.aborts x → lb ∉ Block.aborts x → Block.remap (fun c => c) (swapLabel la lb) x = x
  | .body b => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Comp.abortSwap_fixed b]
  | .bind ns b bs => by intro la lb ha hb; simp_all [Val.remap, Vals.remap, Comp.remap, Comps.remap, Fields.remap, Cases.remap, Clauses.remap, Block.remap, Val.aborts, Vals.aborts, Comp.aborts, Comps.aborts, Fields.aborts, Cases.aborts, Clauses.aborts, Block.aborts, swapLabel_of_ne, List.mem_append, List.mem_cons, not_or, VTy.remap_id, VTys.remap_id, CTys.remap_id, List.map_id', Comp.abortSwap_fixed b, Block.abortSwap_fixed bs]
end

mutual
theorem Val.aborts_labelAbort : ∀ x : Val, ∀ l : Nat,
    (Val.aborts (Val.labelAbort l x)).filter (· != l) = (Val.aborts x).filter (· != l)
  | .var i => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte]
  | .tag t => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte]
  | .tuple vs => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Vals.aborts_labelAbort vs l]
  | .thunk b => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Comp.aborts_labelAbort b l]
  | .roll x t w => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Val.aborts_labelAbort w l]
  | .unroll w => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Val.aborts_labelAbort w l]
  | .cap k n t => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte]
theorem Vals.aborts_labelAbort : ∀ x : List Val, ∀ l : Nat,
    (Vals.aborts (Vals.labelAbort l x)).filter (· != l) = (Vals.aborts x).filter (· != l)
  | [] => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte]
  | w :: ws => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Val.aborts_labelAbort w l, Vals.aborts_labelAbort ws l]
theorem Comp.aborts_labelAbort : ∀ x : Comp, ∀ l : Nat,
    (Comp.aborts (Comp.labelAbort l x)).filter (· != l) = (Comp.aborts x).filter (· != l)
  | .var i => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte]
  | .ret w => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Val.aborts_labelAbort w l]
  | .letE c b => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Comp.aborts_labelAbort c l, Comp.aborts_labelAbort b l]
  | .force w => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Val.aborts_labelAbort w l]
  | .fn es ts rs b => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Comp.aborts_labelAbort b l]
  | .app f ws ds => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Comp.aborts_labelAbort f l, Vals.aborts_labelAbort ws l, Comps.aborts_labelAbort ds l]
  | .global n gs => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Vals.aborts_labelAbort gs l]
  | .bundle fs => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Fields.aborts_labelAbort fs l]
  | .bundleApp b t => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Comp.aborts_labelAbort b l]
  | .matchE w bs => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Val.aborts_labelAbort w l, Cases.aborts_labelAbort bs l]
  | .dup w b => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Val.aborts_labelAbort w l, Comp.aborts_labelAbort b l]
  | .drop w => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Val.aborts_labelAbort w l]
  | .handler r cs => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte]
  | .withE bs => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Block.aborts_labelAbort bs l]
  | .perform w op ws => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Val.aborts_labelAbort w l, Vals.aborts_labelAbort ws l]
  | .abort w => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Val.aborts_labelAbort w l]
  | .abortAt k w => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Val.aborts_labelAbort w l]
  | .frame k ns cs b => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Clauses.aborts_labelAbort cs l, Block.aborts_labelAbort b l]
theorem Comps.aborts_labelAbort : ∀ x : List Comp, ∀ l : Nat,
    (Comps.aborts (Comps.labelAbort l x)).filter (· != l) = (Comps.aborts x).filter (· != l)
  | [] => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte]
  | b :: bs => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Comp.aborts_labelAbort b l, Comps.aborts_labelAbort bs l]
theorem Fields.aborts_labelAbort : ∀ x : List (String × Comp), ∀ l : Nat,
    (Fields.aborts (Fields.labelAbort l x)).filter (· != l) = (Fields.aborts x).filter (· != l)
  | [] => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte]
  | (t, b) :: fs => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Comp.aborts_labelAbort b l, Fields.aborts_labelAbort fs l]
theorem Cases.aborts_labelAbort : ∀ x : List (Pat × Comp), ∀ l : Nat,
    (Cases.aborts (Cases.labelAbort l x)).filter (· != l) = (Cases.aborts x).filter (· != l)
  | [] => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte]
  | (p, b) :: bs => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Comp.aborts_labelAbort b l, Cases.aborts_labelAbort bs l]
theorem Clauses.aborts_labelAbort : ∀ x : List Clause, ∀ l : Nat,
    (Clauses.aborts (Clauses.labelAbort l x)).filter (· != l) = (Clauses.aborts x).filter (· != l)
  | [] => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte]
  | .mk n op ts b :: cs => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Comp.aborts_labelAbort b l, Clauses.aborts_labelAbort cs l]
theorem Block.aborts_labelAbort : ∀ x : Block, ∀ l : Nat,
    (Block.aborts (Block.labelAbort l x)).filter (· != l) = (Block.aborts x).filter (· != l)
  | .body b => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Comp.aborts_labelAbort b l]
  | .bind ns b bs => by intro l; simp only [Val.aborts, Val.labelAbort, Vals.aborts, Vals.labelAbort, Comp.aborts, Comp.labelAbort, Comps.aborts, Comps.labelAbort, Fields.aborts, Fields.labelAbort, Cases.aborts, Cases.labelAbort, Clauses.aborts, Clauses.labelAbort, Block.aborts, Block.labelAbort, List.filter_append, List.filter_cons, List.filter_nil, bne_self_eq_false, Bool.false_eq_true, ↓reduceIte, Comp.aborts_labelAbort b l, Block.aborts_labelAbort bs l]
end

theorem Comp.mem_aborts_labelAbort {x : Comp} (h : k ≠ l) (hk : k ∈ Comp.aborts x) :
    k ∈ Comp.aborts (Comp.labelAbort l x) := by
  have : k ∈ (Comp.aborts x).filter (· != l) := List.mem_filter.mpr ⟨hk, by simpa using h⟩
  rw [← Comp.aborts_labelAbort x l] at this
  exact (List.mem_filter.mp this).1

theorem Clauses.mem_aborts {cs : List Clause} (h : k ∈ Clauses.aborts cs) :
    ∃ a op ts b, Clause.mk a op ts b ∈ cs ∧ k ∈ b.aborts := by
  induction cs with
  | nil => simp [Clauses.aborts] at h
  | cons c cs ih =>
    obtain ⟨a, op, ts, b⟩ := c
    simp only [Clauses.aborts, List.mem_append] at h
    rcases h with h | h
    · exact ⟨a, op, ts, b, List.mem_cons_self, h⟩
    · obtain ⟨a', op', ts', b', hm, hk⟩ := ih h
      exact ⟨a', op', ts', b', List.mem_cons_of_mem _ hm, hk⟩

theorem Clauses.aborts_of_mem {cs : List Clause} (hm : Clause.mk a op ts b ∈ cs) (hk : k ∈ b.aborts) :
    k ∈ Clauses.aborts cs := by
  induction cs with
  | nil => cases hm
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    simp only [Clauses.aborts, List.mem_append]
    rcases List.mem_cons.mp hm with he | hm
    · cases he; exact .inl hk
    · exact .inr (ih hm)

/- A typed term names only abort boundaries in its scope: an inner scope adds no boundary
the term itself names, and a clause's boundary is its own fresh one. -/
mutual
theorem ValTy.aborts_in : ValTy sig s A Γ Δ v t m → v.FrameFree → ∀ k ∈ v.aborts, Resource.abort k ∈ s
  | .var _ _ _, _ => by simp [Val.aborts]
  | .tag, _ => by simp [Val.aborts]
  | .cap _ _, _ => by simp [Val.aborts]
  | .plainVar _ _ _, _ => by simp [Val.aborts]
  | .tuple h, ff => fun k hk => ValsTy.aborts_in h ff k hk
  | .thunk hm _ h, ff => fun k hk => hm.subset (CompTy.aborts_in h ff k hk)
  | .roll _ h, ff => fun k hk => ValTy.aborts_in h ff k hk
  | .unroll h _ _, ff => fun k hk => ValTy.aborts_in h ff k hk
  | .sub h _ _ _ _, ff => fun k hk => ValTy.aborts_in h ff k hk
theorem ValsTy.aborts_in : ValsTy sig s A Γ Δ vs ts m → Vals.FrameFree vs →
    ∀ k ∈ Vals.aborts vs, Resource.abort k ∈ s
  | .nil, _ => by simp [Vals.aborts]
  | .cons h hs _, ff => fun k hk => by
    simp only [Vals.aborts, List.mem_append] at hk
    exact hk.elim (ValTy.aborts_in h ff.1 k) (ValsTy.aborts_in hs ff.2 k)
theorem CompTy.aborts_in : CompTy sig s A Γ Δ es c r m → FrameFree c → ∀ k ∈ c.aborts, Resource.abort k ∈ s
  | .var _ _ _ _, _ => by simp [Comp.aborts]
  | .ret h, ff => fun k hk => ValTy.aborts_in h ff k hk
  | .letE h hb, ff => fun k hk => by
    simp only [Comp.aborts, List.mem_append] at hk
    exact hk.elim (CompTy.aborts_in h ff.1 k) (CompTy.aborts_in hb ff.2 k)
  | .force h, ff => fun k hk => ValTy.aborts_in h ff k hk
  | .fn hms _ hb _, ff => fun k hk =>
    hms.subset ((Scope.mem_shift_noncall (fun j hj => by cases hj)).mp
      (List.mem_of_ne_of_mem (by intro he; cases he) (CompTy.aborts_in hb ff k hk)))
  | .app hf _ hv hc, ff => fun k hk => by
    simp only [Comp.aborts, List.mem_append] at hk
    rcases hk with (hk | hk) | hk
    · exact CompTy.aborts_in hf ff.1 k hk
    · exact ValsTy.aborts_in hv ff.2.1 k hk
    · exact CompsTy.aborts_in hc ff.2.2 k hk
  | .global _ _ hv _ _, ff => fun k hk => ValsTy.aborts_in hv ff k hk
  | .bundle hf _, ff => FieldsTy.aborts_in hf ff
  | .bundleApp h _, ff => fun k hk => CompTy.aborts_in h ff k hk
  | .matchE hv _ hc _, ff => fun k hk => by
    simp only [Comp.aborts, List.mem_append] at hk
    exact hk.elim (ValTy.aborts_in hv ff.1 k) (CasesTy.aborts_in hc ff.2 k)
  | .dup hv hb, ff => fun k hk => by
    simp only [Comp.aborts, List.mem_append] at hk
    exact hk.elim (ValTy.aborts_in hv ff.1 k) (CompTy.aborts_in hb ff.2 k)
  | .drop hv, ff => fun k hk => ValTy.aborts_in hv ff k hk
  | .handler hms _ _ hc, ff => fun k hk => hms.subset (ClausesTy.aborts_in hc ff k hk)
  | @CompTy.withE _ m r k s A Γ Δ es L _ _ _ hb, ff => by
    obtain ⟨l, hl⟩ := fresh_exists (L ++ Scope.labels s)
    exact BlockTy.aborts_in (hb l (fun h => hl (List.mem_append_left _ h))
      (fun h => hl (List.mem_append_right _ h))) ff
  | .abortAt _ hl hv _, ff => fun k hk => by
    simp only [Comp.aborts, List.mem_cons] at hk
    rcases hk with rfl | hk
    · exact hl
    · exact ValTy.aborts_in hv ff k hk
  | .perform hv _ hvs _, ff => fun k hk => by
    simp only [Comp.aborts, List.mem_append] at hk
    exact hk.elim (ValTy.aborts_in hv ff.1 k) (ValsTy.aborts_in hvs ff.2 k)
  | .frame _ _ _ _ _ _, ff => ff.elim
  | .sub h _ _ _ _, ff => fun k hk => CompTy.aborts_in h ff k hk
  | .effects h _, ff => CompTy.aborts_in h ff
  | .plain h _, ff => fun k hk => CompTy.aborts_in h ff k hk
  | .botGlobal h, ff => CompTy.aborts_in h ff
  | .performBot hv hvs, ff => fun k hk => by
    simp only [Comp.aborts, List.mem_append] at hk
    exact hk.elim (ValTy.aborts_in hv ff.1 k) (ValsTy.aborts_in hvs ff.2 k)
  | .globalBot _ hv _ _ _, ff => fun k hk => ValsTy.aborts_in hv ff k hk
theorem CompsTy.aborts_in : CompsTy sig s A Γ Δ cs rs m → Comps.FrameFree cs →
    ∀ k ∈ Comps.aborts cs, Resource.abort k ∈ s
  | .nil, _ => by simp [Comps.aborts]
  | .cons h hs _, ff => fun k hk => by
    simp only [Comps.aborts, List.mem_append] at hk
    exact hk.elim (CompTy.aborts_in h ff.1 k) (CompsTy.aborts_in hs ff.2 k)
theorem FieldsTy.aborts_in : FieldsTy sig s A Γ Δ es fs ts m → Fields.FrameFree fs →
    ∀ k ∈ Fields.aborts fs, Resource.abort k ∈ s
  | .nil, _ => by simp [Fields.aborts]
  | .cons h hs _, ff => fun k hk => by
    simp only [Fields.aborts, List.mem_append] at hk
    exact hk.elim (CompTy.aborts_in h ff.1 k) (FieldsTy.aborts_in hs ff.2 k)
theorem CasesTy.aborts_in : CasesTy sig s A Γ Δ es t mv bs r m → Cases.FrameFree bs →
    ∀ k ∈ Cases.aborts bs, Resource.abort k ∈ s
  | .nil, _ => by simp [Cases.aborts]
  | .cons _ h hs _, ff => fun k hk => by
    simp only [Cases.aborts, List.mem_append] at hk
    exact hk.elim (CompTy.aborts_in h ff.1 k) (CasesTy.aborts_in hs ff.2 k)
theorem ClausesTy.aborts_in : ClausesTy sig s A Γ Δ es r cs caps → Clauses.FrameFree cs →
    ∀ k ∈ Clauses.aborts cs, Resource.abort k ∈ s
  | .mk L _ _ sound _ _ bodies _, ff => fun k hk => by
    obtain ⟨cap, op, ts, b, hm, hkb⟩ := Clauses.mem_aborts hk
    obtain ⟨hcap, o, ho, rfl⟩ := sound cap op ts b hm
    obtain ⟨l, hl⟩ := fresh_exists (k :: L ++ Scope.labels s)
    have hlk : l ≠ k := fun h => hl (by simp [h])
    have hlL : l ∉ L := fun h => hl (by simp [h])
    have hls : l ∉ Scope.labels s := fun h => hl (by simp [h])
    have := CompTy.aborts_in (bodies cap op o b hcap ho hm l hlL hls)
      ((Comp.frameFree_labelAbort b l).mpr (Clauses.frameFree_mem ff hm)) k
      (Comp.mem_aborts_labelAbort (Ne.symm hlk) hkb)
    exact List.mem_of_ne_of_mem (fun he => hlk (Resource.abort.inj he).symm) this
theorem BlockTy.aborts_in : BlockTy sig top s A Γ Δ es l r m blk → Block.FrameFree blk →
    ∀ j ∈ Block.aborts blk, Resource.abort j ∈ top ++ s
  | .body hb, ff => fun k hk => CompTy.aborts_in hb ff k hk
  | .bind hh _ _ hb, ff => fun j hj => by
    simp only [Block.aborts, List.mem_append] at hj
    rcases hj with hj | hj
    · exact CompTy.aborts_in hh ff.1 j hj
    · rcases List.mem_append.mp (BlockTy.aborts_in hb ff.2 j hj) with h | h
      · exact List.mem_append_left _ h
      · rcases List.mem_append.mp h with h | h
        · exact absurd h (capScope_no_abort _ _ _)
        · exact List.mem_append_right _ h
end

theorem Scope.remap_abortSwap_fixed {a b : Nat} {s : Scope} (ha : Resource.abort a ∉ s)
    (hb : Resource.abort b ∉ s) : Scope.remap (fun c => c) (swapLabel a b) s = s := by
  apply map_fixed'
  intro r hr
  cases r with
  | capability c => rfl
  | abort k =>
    have h1 : a ≠ k := fun h => ha (h ▸ hr)
    have h2 : b ≠ k := fun h => hb (h ▸ hr)
    simp only [Resource.remap, swapLabel_of_ne h1 h2]
  | call k => rfl

/- A running block with nothing installed keeps its boundary above the block. -/
theorem keeps_frame (hwf : AbortEnv.WF s A) (hl : Resource.abort l ∉ s) :
    AbortEnv.Keeps s A ((l, e) :: A) := fun j t mb hA hj =>
  let ⟨h1, h2⟩ := hwf j t mb hA hj
  ⟨h1, h2, by rw [AbortEnv.lookup_cons_ne _ _ (fun he : j = l => hl (he ▸ hj))]; exact hA⟩

theorem BlockTy.frameTop : BlockTy sig [] s A Γ Δ es l r m k → Block.FrameFree k → AbortEnv.WF s A →
    Resource.abort l ∉ s → BlockTy sig [.abort l] s ((l, e) :: A) Γ Δ es l r m k
  | .body hb, ff, hwf, hl => .body (CompTy.extend hb ff (List.suffix_cons _ _) (keeps_frame hwf hl))
  | .bind hh hmh hfit hb, ff, hwf, hl =>
    .bind (CompTy.extend hh ff.1 (List.suffix_cons _ _) (keeps_frame hwf hl)) hmh hfit
      (BlockTy.frameTop hb ff.2 (hwf.front (capScope_no_abort _ · _))
        (fun h => (List.mem_append.mp h).elim (capScope_no_abort _ _ _) hl))

set_option linter.unusedSectionVars false in
section
variable {p : Program} (hp : p.WellTyped)
include hp

/- A block run makes its boundary first, with nothing installed. The block is checked at
every fresh boundary; a label swap moves it to the step's boundary `l`. -/
theorem preserve_destructure (h : CompTy p.signature s A [] [] es (.withE k) r m)
    (hok : RuntimeOK (.withE k)) (hinv : RunInv s A es) (hls : l ∉ Scope.labels s)
    (hfr : Fresh l (.withE k)) :
    CompTy p.signature s A [] [] es (.frame l [] [] k) r m := by
  obtain ⟨q, mq, ⟨t, L, rfl, hwt, hn, hms, hb⟩, hw⟩ := expose h
  have hst := hp.formed.stable
  have hes : ∀ c ∈ es, Resource.capability c ∈ s := fun c hc => (hinv.1 c).mp hc
  have hlk : l ∉ k.labels := hfr
  have hlmq : l ∉ Scope.labels mq := fun h => hls (labels_of_suffix hms h)
  obtain ⟨l', hl'⟩ := fresh_exists (L ++ Scope.labels s ++ k.labels ++ [l])
  have hl'L : l' ∉ L := fun h => hl' (by simp [h])
  have hl's : l' ∉ Scope.labels s := fun h => hl' (by simp [h])
  have hl'k : l' ∉ k.labels := fun h => hl' (by simp [h])
  have hl'mq : l' ∉ Scope.labels mq := fun h => hl's (labels_of_suffix hms h)
  have hb1 := BlockTy.remap (swap_remapOK l' l) hp.1 (hst _) (hb l' hl'L hl's) hok (swap_capOK _ _ _)
  simp only [Scope.remap_swap_fixed hl's hls, AbortEnv.swap_fixed hinv.entries hl's hls,
    effects_swap_fixed_of hes hl's hls, swapLabel_left, VTy.swap_fixed_of hwt hl'mq hlmq,
    Scope.remap_swap_fixed hl'mq hlmq, Block.swap_fixed k l' l hl'k hlk] at hb1
  simp only [Scope.remap, ValueContext.remap, ComputationContext.remap, List.map_nil] at hb1
  have hb2 := BlockTy.frameTop (e := (t, mq)) hb1 hok hinv.wf (fun h => hls (abort_mem_labels h))
  exact hw.cast (.frame hls hwt hn (.intro (fun _ _ => []) (fun _ _ => [])
    (fun _ _ h => by cases h) (fun _ _ _ _ h => by cases h) (fun _ _ => List.nil_suffix)
    (fun _ _ _ h => by cases h) (fun _ _ => .inl List.nil_suffix) hms (fun _ _ => List.nil_suffix)
    (fun _ _ _ _ _ h => by cases h) List.nodup_nil) hms hb2)

/- A binding that reached its handler installs it. Each clause moves from a fresh abort
boundary to the block's boundary `l`; only the abort boundary moves, since the clause may
use capabilities the block bound before it, which carry `l` (spec :298). The rest of the
block takes the capability values of the new names (spec :373). -/
theorem preserve_install
    (h : CompTy p.signature s A [] [] es (.frame l ns cs (.bind ns' (.handler r0 cs') k)) r m)
    (hok : RuntimeOK (.frame l ns cs (.bind ns' (.handler r0 cs') k))) (hinv : RunInv s A es) :
    CompTy p.signature s A [] [] es
      (.frame l (ns' ++ ns) (install l ns' cs' ++ cs) (k.instantiate (capValues l ns'))) r m := by
  obtain ⟨q, mq, ⟨r1, rfl, hf, hwr, hn, hcs, hms, hb⟩, hw⟩ := expose h
  have hst := hp.formed.stable
  have hff' : Clauses.FrameFree cs' := hok.2.1
  have hffk : Block.FrameFree k := hok.2.2
  -- names
  simp only [Block.names] at hn
  have hn0 := hn
  simp only [List.map_append] at hn
  obtain ⟨_, hn2, hdisj⟩ := List.nodup_append.mp hn
  obtain ⟨hns', _, _⟩ := List.nodup_append.mp hn2
  have hdisj' : ∀ a cap cap', (a, cap) ∈ ns' → (a, cap') ∉ ns := fun a cap cap' h1 h2 =>
    hdisj _ (List.mem_map.mpr ⟨_, h2, rfl⟩) _ (List.mem_append_left _ (List.mem_map.mpr ⟨_, h1, rfl⟩)) rfl
  have hcapS : capScope l (ns' ++ ns) = capScope l ns' ++ capScope l ns := by
    simp [capScope, capRefs, Effects.capRefs]
  have hcapR : capRefs l (ns' ++ ns) = capRefs l ns' ++ capRefs l ns := by
    simp [capRefs, Effects.capRefs]
  have hE : Included (capRefs l ns ++ es) (capRefs l (ns' ++ ns) ++ es) := fun x hx => by
    rw [hcapR, List.append_assoc]; exact List.mem_append_right _ hx
  have hSS : capScope l ns ++ s <:+ capScope l (ns' ++ ns) ++ s := by
    rw [hcapS, List.append_assoc]; exact List.suffix_append _ _
  cases hb with
  | bind hh hmh hfit hrest =>
  -- the handler and its clauses
  obtain ⟨_, mh', hmh', _, _, _, hc⟩ := handler_inv hh
  have hS0 : mh' <:+ capScope l ns ++ s := hmh'.trans hmh
  have hlmh : Resource.abort l ∉ mh' := fun h => by
    rcases List.mem_append.mp (hS0.subset h) with h | h
    · exact capScope_no_abort l l ns h
    · exact hf (abort_mem_labels h)
  rw [AbortEnv.restrict_cons_not A hlmh] at hc
  have hca := ClausesTy.aborts_in hc hff'
  cases hc with
  | mk L loc _ sound complete hloc bodies keys =>
  cases hcs with
  | intro sc lc complete0 sound0 hsc0 hfr0 hfit0 _ hloc0 bodies0 keys0 =>
  -- a handler clause, moved to the boundary `l`
  have hbody : ∀ a cap op o b0, (a, cap) ∈ ns' → OperationAt p.signature cap op o →
      Clause.mk cap op o.params b0 ∈ cs' →
      CompTy p.signature (.abort l :: mh') ((l, (r1, mh')) :: AbortEnv.restrict A mh')
        (o.params.map (·, .abort l :: mh') ++ []) [] (capRefs l (ns' ++ ns) ++ es)
        (b0.labelAbort l) (.ret o.result) (loc cap op) := by
    intro a cap op o b0 hname ho hm
    obtain ⟨l2, hl2⟩ := fresh_exists (l :: L ++ Scope.labels s ++ Scope.labels mh')
    have hl2L : l2 ∉ L := fun h => hl2 (by simp [h])
    have hl2s : l2 ∉ Scope.labels s := fun h => hl2 (by simp [h])
    have hl2mh : l2 ∉ Scope.labels mh' := fun h => hl2 (by simp [h])
    have hl2mh' : Resource.abort l2 ∉ mh' := fun h => hl2mh (abort_mem_labels h)
    have hb2 := bodies cap op o b0 (List.mem_map.mpr ⟨_, hname, rfl⟩) ho hm l2 hl2L hl2mh
    have hff0 : FrameFree b0 := Clauses.frameFree_mem hff' hm
    have hc2 := CompTy.remap (abortSwap_remapOK l2 l) hp.1 (hst _) hb2
      ((Comp.frameFree_labelAbort b0 l2).mpr hff0) (fun _ _ => rfl)
    have hop := operation_closed hp.1 ho
    have h0a : l2 ∉ Comp.aborts b0 := fun h => hl2mh' (hca l2 (Clauses.aborts_of_mem hm h))
    have h0b : l ∉ Comp.aborts b0 := fun h => hlmh (hca l (Clauses.aborts_of_mem hm h))
    have hfix := Scope.remap_abortSwap_fixed hl2mh' hlmh
    have hfixl := Scope.remap_abortSwap_fixed (fun h => hl2mh' ((hloc cap op).subset h))
      (fun h => hlmh ((hloc cap op).subset h))
    have hAfix : AbortEnv.remap (fun c => c) (swapLabel l2 l) (AbortEnv.restrict A mh') =
        AbortEnv.restrict A mh' := by
      unfold AbortEnv.remap
      apply map_fixed'
      rintro ⟨j, t, mb⟩ he
      obtain ⟨hA, hjm⟩ := AbortEnv.mem_restrict.mp he
      have hjm : Resource.abort j ∈ mh' := hjm
      obtain ⟨_, hmb, _⟩ := hinv.entries j t mb hA
      have h1 : Resource.abort l2 ∉ mb := fun h => hl2s (abort_mem_labels (hmb.subset h))
      have h2 : Resource.abort l ∉ mb := fun h => hf (abort_mem_labels (hmb.subset h))
      have hj2 : l2 ≠ j := fun h => hl2mh' (h ▸ hjm)
      have hjl : l ≠ j := fun h => hlmh (h ▸ hjm)
      show (swapLabel l2 l j, VTy.remap (fun c => c) t, Scope.remap (fun c => c) (swapLabel l2 l) mb) = (j, t, mb)
      rw [swapLabel_of_ne hj2 hjl, VTy.remap_id, Scope.remap_abortSwap_fixed h1 h2]
    simp only [ValueContext.remap_append_map, Scope.remap_cons', Resource.remap, swapLabel_left,
      hfix, hfixl, AbortEnv.remap_cons', hAfix, ← VTys.remap_eq_map, VTys.remap_closed _ hop.1,
      List.map_id', Comp.remap_labelAbort, Comp.abortSwap_fixed b0 l2 l h0a h0b, CTy.remap,
      VTy.remap_closed _ hop.2, VTy.remap_id] at hc2
    simp only [ValueContext.remap, ComputationContext.remap, List.map_nil] at hc2
    exact .effects hc2 hE
  -- each installed slot keeps the scope of the handler it came from
  have hex : ∀ a op, ∃ sc lc : Scope, sc <:+ capScope l (ns' ++ ns) ++ s ∧
      (∀ cap, (a, cap) ∈ ns' ++ ns → Resource.capability (.local l a cap) ∉ sc) ∧
      (sc <:+ mq ∨ r1.plain = true) ∧ lc <:+ sc ∧
      ∀ cap o b, (a, cap) ∈ ns' ++ ns → OperationAt p.signature cap op o →
        Clause.mk a op o.params b ∈ install l ns' cs' ++ cs →
        CompTy p.signature (Resource.abort l :: sc) ((l, (r1, sc)) :: AbortEnv.restrict A sc)
          (o.params.map (·, Resource.abort l :: sc) ++ []) [] (capRefs l (ns' ++ ns) ++ es) b
          (.ret o.result) lc := by
    intro a op
    by_cases ha : ∃ cap, (a, cap) ∈ ns'
    · obtain ⟨cap0, hc0⟩ := ha
      refine ⟨mh', loc cap0 op, hS0.trans hSS, ?_, hfit.imp (fun h => hmh'.trans h) id, hloc cap0 op, ?_⟩
      · intro cap hcap hmem
        rcases List.mem_append.mp (hS0.subset hmem) with h | h
        · rcases List.mem_append.mp hcap with h' | h'
          · exact hdisj' a cap0 cap hc0 (capScope_mem h).2
          · exact hdisj' a cap0 cap hc0 h'
        · exact hf (List.mem_flatMap.mpr ⟨_, h, by simp [Resource.labels, Effects.CapRef.labels]⟩)
      · intro cap o b hname ho hm
        rcases List.mem_append.mp hm with hm | hm
        · obtain ⟨cap1, b0, hn1, hc1, rfl⟩ := install_origin hm
          have e1 : cap1 = cap0 := Core.pair_unique hns' hn1 hc0
          have e2 : cap = cap0 := by
            rcases List.mem_append.mp hname with h | h
            · exact Core.pair_unique hns' h hc0
            · exact absurd h (hdisj' a cap0 cap hc0)
          rw [e1] at hc1
          rw [e2] at ho
          exact hbody a cap0 op o b0 hc0 ho hc1
        · obtain ⟨cap', _, hn', _, _⟩ := sound0 a op o.params b hm
          exact absurd hn' (hdisj' a cap0 cap' hc0)
    · refine ⟨sc a op, lc a op, (hsc0 a op).trans hSS, ?_, hfit0 a op, hloc0 a op, ?_⟩
      · intro cap hcap
        rcases List.mem_append.mp hcap with h | h
        · exact absurd ⟨cap, h⟩ ha
        · exact hfr0 a cap op h
      · intro cap o b hname ho hm
        rcases List.mem_append.mp hm with hm | hm
        · obtain ⟨cap1, _, hn1, _, _⟩ := install_origin hm
          exact absurd ⟨cap1, hn1⟩ ha
        · have hname' : (a, cap) ∈ ns := by
            rcases List.mem_append.mp hname with h | h
            · exact absurd ⟨cap, h⟩ ha
            · exact h
          exact .effects (bodies0 a cap op o b hname' ho hm) hE
  have hfc : FrameClausesTy p.signature s A [] [] (capRefs l (ns' ++ ns) ++ es) l r1 mq
      (install l ns' cs' ++ cs) (ns' ++ ns) := by
    refine .intro (fun a op => Classical.choose (hex a op))
      (fun a op => Classical.choose (Classical.choose_spec (hex a op))) ?_ ?_
      (fun a op => (Classical.choose_spec (Classical.choose_spec (hex a op))).1)
      (fun a cap op => (Classical.choose_spec (Classical.choose_spec (hex a op))).2.1 cap)
      (fun a op => (Classical.choose_spec (Classical.choose_spec (hex a op))).2.2.1) hms
      (fun a op => (Classical.choose_spec (Classical.choose_spec (hex a op))).2.2.2.1)
      (fun a cap op o b hname ho hm => (Classical.choose_spec (Classical.choose_spec (hex a op))).2.2.2.2
        cap o b hname ho hm) ?_
    · intro a cap hname op o ho
      rcases List.mem_append.mp hname with h | h
      · obtain ⟨b, hb⟩ := complete cap (List.mem_map.mpr ⟨_, h, rfl⟩) op o ho
        exact ⟨_, List.mem_append_left _ (install_has h hb)⟩
      · obtain ⟨b, hb⟩ := complete0 a cap h op o ho
        exact ⟨b, List.mem_append_right _ hb⟩
    · intro a op ts b hm
      rcases List.mem_append.mp hm with hm | hm
      · obtain ⟨cap, b0, hn1, hc1, _⟩ := install_origin hm
        obtain ⟨_, o, ho, he⟩ := sound cap op ts b0 hc1
        exact ⟨cap, o, List.mem_append_left _ hn1, ho, he⟩
      · obtain ⟨cap, o, hn1, ho, he⟩ := sound0 a op ts b hm
        exact ⟨cap, o, List.mem_append_right _ hn1, ho, he⟩
    · rw [Clauses.keys_append]
      refine List.nodup_append.mpr ⟨install_keys_nodup l ns' hns' cs' keys, keys0, ?_⟩
      intro k1 h1 k2 h2 he
      subst he
      obtain ⟨a, op, _, _, hm1, rfl⟩ := Clauses.mem_keys.mp h1
      obtain ⟨cap, _, hn1, _, _⟩ := install_origin hm1
      obtain ⟨a2, op2, _, _, hm2, he2⟩ := Clauses.mem_keys.mp h2
      simp only [Prod.mk.injEq] at he2
      obtain ⟨rfl, rfl⟩ := he2
      obtain ⟨cap2, _, hn2, _, _⟩ := sound0 _ _ _ _ hm2
      exact hdisj' _ _ _ hn1 hn2
  -- the rest of the block, with the new capability values
  have hS : capScope l ns' ++ (capScope l ns ++ s) = capScope l (ns' ++ ns) ++ s := by
    rw [hcapS, List.append_assoc]
  have hR : capRefs l ns' ++ (capRefs l ns ++ es) = capRefs l (ns' ++ ns) ++ es := by
    rw [hcapR, List.append_assoc]
  rw [hS, hR] at hrest
  have hA' : ∀ j t mb, ((l, (r1, mq)) :: A).lookup j = some (t, mb) →
      Resource.abort j ∈ [Resource.abort l] ++ (capScope l (ns' ++ ns) ++ s) →
      mb <:+ capScope l (ns' ++ ns) ++ s ∧ Resource.abort j ∉ mb := by
    intro j t mb hlk hj
    by_cases hjl : j = l
    · rw [hjl, AbortEnv.lookup_cons_self] at hlk
      cases hlk
      exact ⟨hms.trans (List.suffix_append _ _), fun h => hf (abort_mem_labels (hjl ▸ hms.subset h))⟩
    · rw [AbortEnv.lookup_cons_ne _ _ hjl] at hlk
      have hjs : Resource.abort j ∈ s := by
        rcases List.mem_append.mp hj with h | h
        · exact absurd (Resource.abort.inj (List.mem_singleton.mp h)) hjl
        · rcases List.mem_append.mp h with h | h
          · exact absurd h (capScope_no_abort l j _)
          · exact h
      obtain ⟨h1, h2⟩ := hinv.wf j t mb hlk hjs
      exact ⟨h1.trans (List.suffix_append _ _), h2⟩
  have hwf : AbortEnv.WF ([Resource.abort l] ++ (capScope l (ns' ++ ns) ++ s)) ((l, (r1, mq)) :: A) :=
    fun j t mb hlk hj => let ⟨h1, h2⟩ := hA' j t mb hlk hj; ⟨h1.trans (List.suffix_cons _ _), h2⟩
  obtain ⟨mv, hcv, hmv⟩ := capValues_typed (sig := p.signature) (A := (l, (r1, mq)) :: A) (Γ := [])
    (Δ := []) l (S := [Resource.abort l] ++ (capScope l (ns' ++ ns) ++ s))
    (T := capScope l (ns' ++ ns) ++ s) (List.suffix_cons _ _) ns'
    (fun x hx => List.mem_append_left _ (by rw [hcapS]; exact List.mem_append_left _ hx))
  have hsub := SubOK.args (sig := p.signature) hwf (List.suffix_cons _ _) hcv hmv
    (capValues_frameFree l ns') CompsTy.nil trivial
  have hblock := BlockTy.subst hrest hffk
    (fun x hx => by simp at hx; subst hx; simp [Resource.labels]) hA'
    (fun i t n hi => .inl (by
      rw [List.append_nil, List.getElem?_map] at hi
      cases hx : (capTypes l ns')[i]? with
      | none => simp [hx] at hi
      | some x =>
        simp only [hx, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
        exact hi.2 ▸ List.suffix_refl _))
    (fun i sc q hi => by simp at hi) hsub
  have hn' : (((ns' ++ ns) ++ Block.names (k.instantiate (capValues l ns'))).map Prod.fst).Nodup := by
    rw [Block.instantiate, Block.names_subst]
    have hperm : List.Perm (((ns' ++ ns) ++ k.names).map Prod.fst) ((ns ++ (ns' ++ k.names)).map Prod.fst) := by
      apply List.Perm.map
      rw [← List.append_assoc]
      exact List.perm_append_comm.append_right _
    exact hperm.nodup_iff.mpr hn0
  exact hw.cast (.frame hf hwr hn' hfc hms hblock)
end

end Lumo.Soundness.Unified
