import Lumo.Check
import Lumo.Lower
/-!
T1 (closure-free core): \`insert\` produces LTIR that the exactly-once checker accepts.
-/
namespace Lumo

def NotD (x : String) : Prop := ∀ z, x ≠ dname z

theorem dname_ne_underscore (z : String) : dname z ≠ "_" := by
  intro h
  have := congrArg String.length h
  have h1 : ("_" : String).length = 1 := by decide
  have h2 : ("%dup:" : String).length = 5 := by decide
  simp only [dname, String.length_append, h1, h2] at this
  omega

theorem dname_ne_self (z : String) : dname z ≠ z := by
  intro h
  have := congrArg String.length h
  have h2 : ("%dup:" : String).length = 5 := by decide
  simp only [dname, String.length_append, h2] at this
  omega

/-! ## dedup -/

theorem mem_dedupAux : ∀ (l seen : List String) (x : String), x ∈ dedupAux seen l ↔ x ∈ l ∧ x ∉ seen
  | [], seen, x => by simp [dedupAux]
  | a :: l, seen, x => by
    by_cases h : a ∈ seen
    · simp only [dedupAux, h, ite_true, mem_dedupAux l seen x]
      by_cases hx : x = a <;> simp_all
    · simp only [dedupAux, h, ite_false, List.mem_cons, mem_dedupAux l (a :: seen) x]
      by_cases hx : x = a <;> simp_all

theorem nodup_dedupAux : ∀ (l seen : List String), (dedupAux seen l).Nodup
  | [], _ => by simp [dedupAux]
  | a :: l, seen => by
    by_cases h : a ∈ seen
    · simp only [dedupAux, h, ite_true]; exact nodup_dedupAux l seen
    · simp only [dedupAux, h, ite_false]
      refine List.nodup_cons.mpr ⟨?_, nodup_dedupAux l _⟩
      intro hm; have := (mem_dedupAux l (a :: seen) a).mp hm; simp at this

theorem mem_dedup (l : List String) (x : String) : x ∈ dedup l ↔ x ∈ l := by
  simp [dedup, mem_dedupAux]

theorem nodup_dedup (l : List String) : (dedup l).Nodup := nodup_dedupAux l []

/-! ## Predicates -/

mutual
def CF : Expr → Prop
  | .var _ => True
  | .tag _ => True
  | .tuple es => CFs es
  | .letE _ v b => CF v ∧ CF b
  | .matchE v cs => CF v ∧ CFc cs
  | .fn _ _ => False
  | .call f as => CF f ∧ CFs as
  | .thunk _ => False
  | .force e => CF e
  | .ret e => CF e
  | .dup _ => True
  | .drop _ => True
def CFs : Exprs → Prop
  | .nil => True
  | .cons e es => CF e ∧ CFs es
def CFc : Cases → Prop
  | .nil => True
  | .cons _ b cs => CF b ∧ CFc cs
end

-- \`Ok x E\`: closure-free, never rebinds \`x\` (except \`let _\`), contains no \`dup x\` / \`drop x\`.
mutual
def Ok (x : String) : Expr → Prop
  | .var _ => True
  | .tag _ => True
  | .tuple es => OkEs x es
  | .letE y v b => (y = "_" ∨ y ≠ x) ∧ Ok x v ∧ Ok x b
  | .matchE v cs => Ok x v ∧ OkCs x cs
  | .fn _ _ => False
  | .call f as => Ok x f ∧ OkEs x as
  | .thunk _ => False
  | .force e => Ok x e
  | .ret e => Ok x e
  | .dup y => y ≠ x
  | .drop y => y ≠ x
def OkEs (x : String) : Exprs → Prop
  | .nil => True
  | .cons e es => Ok x e ∧ OkEs x es
def OkCs (x : String) : Cases → Prop
  | .nil => True
  | .cons p b cs => x ∉ p.names ∧ Ok x b ∧ OkCs x cs
end

-- Well-scoped SSA LMIR, closure-free core: no dup/drop, every binder fresh w.r.t. the scope.
mutual
def WS (G B : List String) : Expr → Prop
  | .var x => x ∈ B ∨ x ∈ G
  | .tag _ => True
  | .tuple es => WSs G B es
  | .letE x v b => WS G B v ∧
      ((x = "_" ∧ WS G B b) ∨ (x ≠ "_" ∧ x ∉ B ∧ x ∉ G ∧ NotD x ∧ WS G (x :: B) b))
  | .matchE v cs => WS G B v ∧ WSc G B cs
  | .fn _ _ => False
  | .call f as => WS G B f ∧ WSs G B as
  | .thunk _ => False
  | .force e => WS G B e
  | .ret e => WS G B e
  | .dup _ => False
  | .drop _ => False
def WSs (G B : List String) : Exprs → Prop
  | .nil => True
  | .cons e es => WS G B e ∧ WSs G B es
def WSc (G B : List String) : Cases → Prop
  | .nil => True
  | .cons p b cs => (∀ y ∈ p.names, y ≠ "_" ∧ y ∉ B ∧ y ∉ G ∧ NotD y) ∧
      WS G (p.names ++ B) b ∧ WSc G B cs
end

/-! ## Small checker facts -/

theorem chk_dropThen_other {x y : String} (h : y ≠ x) (b : Expr) (s : St) :
    chk y (dropThen x b) s = chk y b s := by
  simp [dropThen, chk, Ne.symm h]

theorem chk_let_pass {x y : String} (h : y = "_" ∨ y ≠ x) (v b : Expr) (s : St) :
    chk x (.letE y v b) s = (chk x v s).bind (chk x b ·) := by
  rcases h with h | h
  · simp [chk, h]
  · by_cases hu : y = "_" <;> simp [chk, hu, h]


/-! ## Insertion for \`x\` leaves every other name's run unchanged -/

mutual
theorem ins_pass (x y : String) (hxy : y ≠ x) :
    ∀ (E : Expr), CF E → ∀ (live : Bool) (s : St), chk y (ins x live E).1 s = chk y E s
  | .var z, _, live, s => by
    by_cases hz : z = x
    · subst hz
      cases live
      · simp [ins]
      · by_cases hd : dname z = y
        · simp [ins, chk, dupUse, hd, Ne.symm hxy, hxy, dname_ne_underscore, consume]
          subst hd; simp [dname_ne_underscore]
        · simp [ins, chk, dupUse, hd, Ne.symm hxy, hxy, dname_ne_underscore]
    · simp [ins, hz]
  | .tag _, _, _, _ => by simp [ins]
  | .tuple es, h, live, s => by
    simp only [CF] at h
    simp only [ins, chk]; exact insEs_pass x y hxy es h live s
  | .letE z v b, h, live, s => by
    simp only [CF] at h
    simp only [ins, chk, ins_pass x y hxy v h.1, ins_pass x y hxy b h.2]
  | .matchE v cs, h, live, s => by
    simp only [CF] at h
    simp only [ins, chk, ins_pass x y hxy v h.1, insCs_pass x y hxy cs h.2]
  | .fn _ _, h, _, _ => by simp [CF] at h
  | .call f as, h, live, s => by
    simp only [CF] at h
    simp only [ins, chk, ins_pass x y hxy f h.1, insEs_pass x y hxy as h.2]
  | .thunk _, h, _, _ => by simp [CF] at h
  | .force e, h, live, s => by
    simp only [CF] at h
    simp only [ins, chk, ins_pass x y hxy e h]
  | .ret e, h, live, s => by
    simp only [CF] at h
    simp only [ins, chk, ins_pass x y hxy e h]
  | .dup _, _, _, _ => by simp [ins]
  | .drop _, _, _, _ => by simp [ins]
theorem insEs_pass (x y : String) (hxy : y ≠ x) :
    ∀ (es : Exprs), CFs es → ∀ (live : Bool) (s : St), chks y (insEs x live es).1 s = chks y es s
  | .nil, _, _, _ => by simp [insEs]
  | .cons e es, h, live, s => by
    simp only [CFs] at h
    simp only [insEs, chks, ins_pass x y hxy e h.1, insEs_pass x y hxy es h.2]
theorem insCs_pass (x y : String) (hxy : y ≠ x) :
    ∀ (cs : Cases), CFc cs → ∀ (live nd : Bool) (s : St),
      chkCs y (fixCs x nd (insCs x live cs)) s = chkCs y cs s
  | .nil, _, _, _, _ => by simp [insCs, fixCs, chkCs]
  | .cons p b cs, h, live, nd, s => by
    simp only [CFc] at h
    have hb : ∀ t, chk y (if (nd && !(ins x live b).2) = true then dropThen x (ins x live b).1
        else (ins x live b).1) t = chk y b t := by
      intro t; split <;> simp [chk_dropThen_other hxy, ins_pass x y hxy b h.1]
    simp only [insCs, fixCs, chkCs, hb, insCs_pass x y hxy cs h.2]
end

/-! ## Insertion for \`x\` is exactly-once for \`x\` -/

mutual
theorem ins_self (x : String) :
    ∀ (E : Expr), Ok x E → ∀ (live : Bool),
      chk x (ins x live E).1 (some true) = some (some (live || !(ins x live E).2)) ∧
      ((ins x live E).2 = false → ∀ s, chk x (ins x live E).1 s = some s)
  | .var z, _, live => by
    by_cases hz : z = x
    · subst hz
      cases live
      · simp [ins, chk, consume]
      · simp [ins, chk, dupUse, borrow, dname_ne_underscore, dname_ne_self]
    · simp [ins, chk, hz]
  | .tag _, _, _ => by simp [ins, chk]
  | .tuple es, h, live => by
    simp only [Ok] at h
    simpa only [ins, chk] using insEs_self x es h live
  | .letE y v b, h, live => by
    simp only [Ok] at h
    obtain ⟨hy, hv, hb⟩ := h
    simp only [ins, chk_let_pass hy]
    have ihb := ins_self x b hb live
    have ihv := ins_self x v hv (live || (ins x live b).2)
    revert ihb ihv
    generalize (ins x live b) = rb
    generalize (ins x (live || rb.2) v) = rv
    intro ihv ihb
    obtain ⟨eb, ub⟩ := rb
    obtain ⟨ev, uv⟩ := rv
    simp only at ihb ihv ⊢
    cases live <;> cases ub <;> cases uv <;> simp_all
  | .matchE v cs, h, live => by
    simp only [Ok] at h
    obtain ⟨hv, hcs⟩ := h
    have hc := insCs_self x cs hcs live
    have ihv := ins_self x v hv (live || anyUsed (insCs x live cs))
    simp only [ins, chk]
    revert hc ihv
    generalize insCs x live cs = l
    intro hc ihv
    have hEa : l.isEmpty = true → anyUsed l = false := by
      intro hE; cases l with
      | nil => rfl
      | cons _ _ => simp at hE
    have hK : ∀ t ∈ l, (live || !(t.2.2 || (anyUsed l && !live))) = (live || !anyUsed l) := by
      intro t ht
      by_cases hu : t.2.2 = true
      · have ha : anyUsed l = true := List.any_eq_true.mpr ⟨t, ht, hu⟩
        cases live <;> simp [ha, hu]
      · simp only [Bool.not_eq_true] at hu
        cases live <;> cases anyUsed l <;> simp [hu]
    have e1 := hc.1 (anyUsed l && !live) (live || !anyUsed l) (by cases live <;> simp) hK
    have e2 := hc.2
    revert e1 e2 hEa ihv
    generalize anyUsed l = a
    generalize l.isEmpty = E
    generalize ins x (live || a) v = rv
    obtain ⟨ev, uv⟩ := rv
    intro ihv hEa e2 e1
    simp only at ihv ⊢
    obtain ⟨ihv1, ihv2⟩ := ihv
    cases live <;> cases a <;> cases uv <;> cases E <;> simp_all
  | .fn _ _, h, _ => by simp [Ok] at h
  | .call f as, h, live => by
    simp only [Ok] at h
    obtain ⟨hf, has⟩ := h
    simp only [ins, chk]
    have iha := insEs_self x as has live
    have ihf := ins_self x f hf (live || (insEs x live as).2)
    revert iha ihf
    generalize (insEs x live as) = ra
    generalize (ins x (live || ra.2) f) = rf
    intro ihf iha
    obtain ⟨ea, ua⟩ := ra
    obtain ⟨ef, uf⟩ := rf
    simp only at iha ihf ⊢
    cases live <;> cases ua <;> cases uf <;> simp_all
  | .thunk _, h, _ => by simp [Ok] at h
  | .force e, h, live => by
    simp only [Ok] at h
    simpa only [ins, chk] using ins_self x e h live
  | .ret e, h, live => by
    simp only [Ok] at h
    simpa only [ins, chk] using ins_self x e h live
  | .dup y, h, live => by
    simp only [Ok] at h
    simp [ins, chk, h]
  | .drop y, h, live => by
    simp only [Ok] at h
    simp [ins, chk, h]
theorem insEs_self (x : String) :
    ∀ (es : Exprs), OkEs x es → ∀ (live : Bool),
      chks x (insEs x live es).1 (some true) = some (some (live || !(insEs x live es).2)) ∧
      ((insEs x live es).2 = false → ∀ s, chks x (insEs x live es).1 s = some s)
  | .nil, _, live => by simp [insEs, chks]
  | .cons e es, h, live => by
    simp only [OkEs] at h
    obtain ⟨he, hes⟩ := h
    simp only [insEs, chks]
    have ihs := insEs_self x es hes live
    have ihe := ins_self x e he (live || (insEs x live es).2)
    revert ihs ihe
    generalize (insEs x live es) = rs
    generalize (ins x (live || rs.2) e) = re
    intro ihe ihs
    obtain ⟨es', us⟩ := rs
    obtain ⟨e', ue⟩ := re
    simp only at ihs ihe ⊢
    cases live <;> cases us <;> cases ue <;> simp_all
theorem insCs_self (x : String) :
    ∀ (cs : Cases), OkCs x cs → ∀ (live : Bool),
      (∀ (nd : Bool) (r : Bool), (nd = true → live = false) →
        (∀ t ∈ insCs x live cs, (live || !(t.2.2 || nd)) = r) →
        chkCs x (fixCs x nd (insCs x live cs)) (some true) =
          some (if (insCs x live cs).isEmpty then none else some (some r))) ∧
      (∀ (s : St), anyUsed (insCs x live cs) = false →
        chkCs x (fixCs x false (insCs x live cs)) s =
          some (if (insCs x live cs).isEmpty then none else some s))
  | .nil, _, live => by simp [insCs, fixCs, chkCs]
  | .cons p b cs, h, live => by
    simp only [OkCs] at h
    obtain ⟨hp, hb, hcs⟩ := h
    have ihb := ins_self x b hb live
    have ihc := insCs_self x cs hcs live
    have hany : ∀ (q : Pat) (e : Expr) (u : Bool) (l : List (Pat × Expr × Bool)),
        anyUsed ((q, e, u) :: l) = (u || anyUsed l) := by
      intro q e u l; simp [anyUsed, List.any_cons]
    constructor
    · intro nd r hnd hK
      have hK0 := hK _ (List.mem_cons_self ..)
      have hK1 : ∀ t ∈ insCs x live cs, (live || !(t.2.2 || nd)) = r :=
        fun t ht => hK t (List.mem_cons_of_mem _ ht)
      have ec := ihc.1 nd r hnd hK1
      simp only [insCs, fixCs, chkCs, hp, ite_false, List.isEmpty_cons] at hK0 ⊢
      rw [ec]
      revert ihb hK0
      generalize (insCs x live cs).isEmpty = E
      generalize ins x live b = rb
      obtain ⟨eb, ub⟩ := rb
      intro ihb hK0
      simp only at ihb hK0 ⊢
      obtain ⟨ihb1, ihb2⟩ := ihb
      cases nd <;> cases ub <;> cases live <;> cases E <;>
        simp_all [dropThen, chk, consume]
    · intro s ha
      simp only [insCs, hany] at ha
      have ec := ihc.2 s (by simp_all)
      simp only [insCs, fixCs, chkCs, hp, ite_false, List.isEmpty_cons, Bool.false_and]
      rw [ec]
      revert ihb ha
      generalize (insCs x live cs).isEmpty = E
      generalize ins x live b = rb
      obtain ⟨eb, ub⟩ := rb
      intro ihb ha
      simp only at ihb ha ⊢
      cases ub <;> cases E <;> simp_all
end


/-! ## Preservation of CF / Ok -/

theorem cf_dropThen {x : String} {b : Expr} (h : CF b) : CF (dropThen x b) := by
  simp [dropThen, CF, h]

theorem ok_dropThen {x y : String} {b : Expr} (hxy : y ≠ x) (h : Ok x b) : Ok x (dropThen y b) := by
  simp [dropThen, Ok, hxy, h]

theorem cf_fixCs (x : String) : ∀ (nd : Bool) (l : List (Pat × Expr × Bool)),
    (∀ t ∈ l, CF t.2.1) → CFc (fixCs x nd l)
  | _, [], _ => by simp [fixCs, CFc]
  | nd, (p, b, u) :: l, h => by
    simp only [fixCs, CFc]
    refine ⟨?_, cf_fixCs x nd l (fun t ht => h t (List.mem_cons_of_mem _ ht))⟩
    have hb := h _ (List.mem_cons_self ..)
    split
    · exact cf_dropThen hb
    · exact hb

theorem ok_fixCs (x y : String) (hxy : y ≠ x) : ∀ (nd : Bool) (l : List (Pat × Expr × Bool)),
    (∀ t ∈ l, x ∉ t.1.names ∧ Ok x t.2.1) → OkCs x (fixCs y nd l)
  | _, [], _ => by simp [fixCs, OkCs]
  | nd, (p, b, u) :: l, h => by
    simp only [fixCs, OkCs]
    have hb := h _ (List.mem_cons_self ..)
    refine ⟨hb.1, ?_, ok_fixCs x y hxy nd l (fun t ht => h t (List.mem_cons_of_mem _ ht))⟩
    split
    · exact ok_dropThen hxy hb.2
    · exact hb.2

mutual
theorem cf_ins (x : String) : ∀ (E : Expr), CF E → ∀ (live : Bool), CF (ins x live E).1
  | .var z, _, live => by
    by_cases hz : z = x
    · subst hz; cases live <;> simp [ins, dupUse, CF]
    · simp [ins, hz, CF]
  | .tag _, _, _ => by simp [ins, CF]
  | .tuple es, h, live => by
    simp only [CF] at h; simp only [ins, CF]; exact cf_insEs x es h live
  | .letE y v b, h, live => by
    simp only [CF] at h; simp only [ins, CF]; exact ⟨cf_ins x v h.1 _, cf_ins x b h.2 _⟩
  | .matchE v cs, h, live => by
    simp only [CF] at h; simp only [ins, CF]
    exact ⟨cf_ins x v h.1 _, cf_fixCs x _ _ (cf_insCs x cs h.2 live)⟩
  | .fn _ _, h, _ => by simp [CF] at h
  | .call f as, h, live => by
    simp only [CF] at h; simp only [ins, CF]; exact ⟨cf_ins x f h.1 _, cf_insEs x as h.2 _⟩
  | .thunk _, h, _ => by simp [CF] at h
  | .force e, h, live => by
    simp only [CF] at h; simp only [ins, CF]; exact cf_ins x e h live
  | .ret e, h, live => by
    simp only [CF] at h; simp only [ins, CF]; exact cf_ins x e h live
  | .dup _, _, _ => by simp [ins, CF]
  | .drop _, _, _ => by simp [ins, CF]
theorem cf_insEs (x : String) : ∀ (es : Exprs), CFs es → ∀ (live : Bool), CFs (insEs x live es).1
  | .nil, _, _ => by simp [insEs, CFs]
  | .cons e es, h, live => by
    simp only [CFs] at h; simp only [insEs, CFs]; exact ⟨cf_ins x e h.1 _, cf_insEs x es h.2 _⟩
theorem cf_insCs (x : String) : ∀ (cs : Cases), CFc cs → ∀ (live : Bool),
    ∀ t ∈ insCs x live cs, CF t.2.1
  | .nil, _, _ => by simp [insCs]
  | .cons p b cs, h, live => by
    simp only [CFc] at h
    intro t ht
    simp only [insCs, List.mem_cons] at ht
    rcases ht with rfl | ht
    · exact cf_ins x b h.1 live
    · exact cf_insCs x cs h.2 live t ht
end

mutual
theorem ok_ins (x y : String) (hxy : y ≠ x) (hd : x ≠ dname y) :
    ∀ (E : Expr), Ok x E → ∀ (live : Bool), Ok x (ins y live E).1
  | .var z, _, live => by
    by_cases hz : z = y
    · subst hz; cases live <;> simp [ins, dupUse, Ok, hxy, Ne.symm hd]
    · simp [ins, hz, Ok]
  | .tag _, _, _ => by simp [ins, Ok]
  | .tuple es, h, live => by
    simp only [Ok] at h; simp only [ins, Ok]; exact ok_insEs x y hxy hd es h live
  | .letE z v b, h, live => by
    simp only [Ok] at h; simp only [ins, Ok]
    exact ⟨h.1, ok_ins x y hxy hd v h.2.1 _, ok_ins x y hxy hd b h.2.2 _⟩
  | .matchE v cs, h, live => by
    simp only [Ok] at h; simp only [ins, Ok]
    exact ⟨ok_ins x y hxy hd v h.1 _, ok_fixCs x y hxy _ _ (ok_insCs x y hxy hd cs h.2 live)⟩
  | .fn _ _, h, _ => by simp [Ok] at h
  | .call f as, h, live => by
    simp only [Ok] at h; simp only [ins, Ok]
    exact ⟨ok_ins x y hxy hd f h.1 _, ok_insEs x y hxy hd as h.2 _⟩
  | .thunk _, h, _ => by simp [Ok] at h
  | .force e, h, live => by
    simp only [Ok] at h; simp only [ins, Ok]; exact ok_ins x y hxy hd e h live
  | .ret e, h, live => by
    simp only [Ok] at h; simp only [ins, Ok]; exact ok_ins x y hxy hd e h live
  | .dup z, h, _ => by simp only [Ok] at h; simp [ins, Ok, h]
  | .drop z, h, _ => by simp only [Ok] at h; simp [ins, Ok, h]
theorem ok_insEs (x y : String) (hxy : y ≠ x) (hd : x ≠ dname y) :
    ∀ (es : Exprs), OkEs x es → ∀ (live : Bool), OkEs x (insEs y live es).1
  | .nil, _, _ => by simp [insEs, OkEs]
  | .cons e es, h, live => by
    simp only [OkEs] at h; simp only [insEs, OkEs]
    exact ⟨ok_ins x y hxy hd e h.1 _, ok_insEs x y hxy hd es h.2 _⟩
theorem ok_insCs (x y : String) (hxy : y ≠ x) (hd : x ≠ dname y) :
    ∀ (cs : Cases), OkCs x cs → ∀ (live : Bool),
      ∀ t ∈ insCs y live cs, x ∉ t.1.names ∧ Ok x t.2.1
  | .nil, _, _ => by simp [insCs]
  | .cons p b cs, h, live => by
    simp only [OkCs] at h
    intro t ht
    simp only [insCs, List.mem_cons] at ht
    rcases ht with rfl | ht
    · exact ⟨h.1, ok_ins x y hxy hd b h.2.1 live⟩
    · exact ok_insCs x y hxy hd cs h.2.2 live t ht
end

/-! ## Scope start: \`manage\` -/

theorem cf_manage1 (x : String) (e : Expr) (h : CF e) : CF (manage1 x e) := by
  unfold manage1
  by_cases hx : x = "_"
  · simp only [hx, ↓reduceIte]; exact h
  · simp only [hx, ↓reduceIte]
    split
    · exact cf_ins x e h false
    · exact cf_dropThen (cf_ins x e h false)

theorem ok_manage1 {x y : String} (hxy : y ≠ x) (hd : x ≠ dname y) (e : Expr) (h : Ok x e) :
    Ok x (manage1 y e) := by
  unfold manage1
  by_cases hy : y = "_"
  · simp only [hy, ↓reduceIte]; exact h
  · simp only [hy, ↓reduceIte]
    split
    · exact ok_ins x y hxy hd e h false
    · exact ok_dropThen hxy (ok_ins x y hxy hd e h false)

theorem manage1_pass {x y : String} (hxy : y ≠ x) (e : Expr) (h : CF e) (s : St) :
    chk y (manage1 x e) s = chk y e s := by
  unfold manage1
  by_cases hx : x = "_"
  · simp only [hx, ↓reduceIte]
  · simp only [hx, ↓reduceIte]
    split
    · exact ins_pass x y hxy e h false s
    · rw [chk_dropThen_other hxy]; exact ins_pass x y hxy e h false s

theorem manage1_self {x : String} (hu : x ≠ "_") (e : Expr) (h : Ok x e) :
    chk x (manage1 x e) (some true) = some (some false) := by
  have ih := ins_self x e h false
  unfold manage1
  simp only [hu, ↓reduceIte]
  revert ih
  generalize ins x false e = r
  obtain ⟨o, u⟩ := r
  intro ih
  cases u <;> simp_all [dropThen, chk, consume]

theorem cf_foldr : ∀ (T : List String) (e : Expr), CF e → CF (T.foldr manage1 e)
  | [], _, h => h
  | t :: T, e, h => by rw [List.foldr_cons]; exact cf_manage1 t _ (cf_foldr T e h)

theorem ok_foldr {x : String} : ∀ (T : List String) (e : Expr), x ∉ T → NotD x → Ok x e →
    Ok x (T.foldr manage1 e)
  | [], _, _, _, h => h
  | t :: T, e, hx, hd, h => by
    rw [List.foldr_cons]
    simp only [List.mem_cons, not_or] at hx
    exact ok_manage1 (Ne.symm hx.1) (hd t) _ (ok_foldr T e hx.2 hd h)

theorem foldr_pass {y : String} : ∀ (T : List String) (e : Expr), y ∉ T → CF e → ∀ s,
    chk y (T.foldr manage1 e) s = chk y e s
  | [], _, _, _, _ => rfl
  | t :: T, e, hy, h, s => by
    rw [List.foldr_cons]
    simp only [List.mem_cons, not_or] at hy
    rw [manage1_pass hy.1 _ (cf_foldr T e h)]
    exact foldr_pass T e hy.2 h s

theorem foldr_self {x : String} (hu : x ≠ "_") (hd : NotD x) : ∀ (T : List String) (e : Expr),
    T.Nodup → x ∈ T → Ok x e → CF e → chk x (T.foldr manage1 e) (some true) = some (some false)
  | [], _, _, hm, _, _ => by simp at hm
  | t :: T, e, hn, hm, ho, hc => by
    rw [List.foldr_cons]
    obtain ⟨htT, hnT⟩ := List.nodup_cons.mp hn
    by_cases ht : t = x
    · subst ht
      exact manage1_self hu _ (ok_foldr T e htT hd ho)
    · have hmT : x ∈ T := by
        simp only [List.mem_cons] at hm
        rcases hm with h | h
        · exact absurd h.symm ht
        · exact h
      rw [manage1_pass (Ne.symm ht) _ (cf_foldr T e hc)]
      exact foldr_self hu hd T e hnT hmT ho hc

theorem mem_manageList {x : String} {names : List String} :
    x ∈ (dedup (names.filter (· ≠ "_"))).reverse ↔ x ∈ names ∧ x ≠ "_" := by
  simp [mem_dedup, List.mem_filter]

theorem nodup_rev {l : List String} (h : l.Nodup) : l.reverse.Nodup := by
  unfold List.Nodup at *
  rw [List.pairwise_reverse]
  exact h.imp (fun h' => Ne.symm h')

theorem cf_manage (names : List String) (e : Expr) (h : CF e) : CF (manage names e) :=
  cf_foldr _ e h

theorem ok_manage {x : String} {names : List String} {e : Expr} (hx : x ∉ names) (hd : NotD x)
    (h : Ok x e) : Ok x (manage names e) :=
  ok_foldr _ e (fun hm => hx (mem_manageList.mp hm).1) hd h

theorem manage_pass {x : String} {names : List String} {e : Expr} (hx : x ∉ names) (h : CF e)
    (s : St) : chk x (manage names e) s = chk x e s :=
  foldr_pass _ e (fun hm => hx (mem_manageList.mp hm).1) h s

theorem manage_self {x : String} {names : List String} {e : Expr} (hx : x ∈ names)
    (hu : x ≠ "_") (hd : NotD x) (h : Ok x e) (hc : CF e) :
    chk x (manage names e) (some true) = some (some false) :=
  foldr_self hu hd _ e (nodup_rev (nodup_dedup _)) (mem_manageList.mpr ⟨hx, hu⟩) h hc

/-! ## \`lowerE\` -/

theorem ws_let_underscore {G B : List String} {b : Expr}
    (hb : ("_" = "_" ∧ WS G B b) ∨ ("_" ≠ "_" ∧ "_" ∉ B ∧ "_" ∉ G ∧ NotD "_" ∧ WS G ("_" :: B) b)) :
    WS G B b := by
  rcases hb with ⟨_, h2⟩ | ⟨h1, _⟩
  · exact h2
  · exact absurd rfl h1

theorem ws_let_named {G B : List String} {y : String} {b : Expr} (hy : y ≠ "_")
    (hb : (y = "_" ∧ WS G B b) ∨ (y ≠ "_" ∧ y ∉ B ∧ y ∉ G ∧ NotD y ∧ WS G (y :: B) b)) :
    y ∉ B ∧ NotD y ∧ WS G (y :: B) b := by
  rcases hb with ⟨h1, _⟩ | ⟨_, h2, _, h4, h5⟩
  · exact absurd h1 hy
  · exact ⟨h2, h4, h5⟩

mutual
theorem cf_lowerE (G : List String) : ∀ (B : List String) (e : Expr), WS G B e → CF (lowerE B e)
  | _, .var _, _ => by simp [lowerE, CF]
  | _, .tag _, _ => by simp [lowerE, CF]
  | B, .tuple es, h => by
    simp only [WS] at h; simp only [lowerE, CF]; exact cf_lowerEs G B es h
  | B, .letE y v b, h => by
    simp only [WS] at h
    obtain ⟨hv, hb⟩ := h
    by_cases hy : y = "_"
    · subst hy
      simp only [lowerE, ↓reduceIte, CF]
      exact ⟨cf_lowerE G B v hv, cf_lowerE G B b (ws_let_underscore hb)⟩
    · obtain ⟨_, _, hb'⟩ := ws_let_named hy hb
      simp only [lowerE, hy, ↓reduceIte, CF]
      exact ⟨cf_lowerE G B v hv, cf_manage _ _ (cf_lowerE G (y :: B) b hb')⟩
  | B, .matchE v cs, h => by
    simp only [WS] at h; simp only [lowerE, CF]
    exact ⟨cf_lowerE G B v h.1, cf_lowerCs G B cs h.2⟩
  | _, .fn _ _, h => by simp [WS] at h
  | B, .call f as, h => by
    simp only [WS] at h; simp only [lowerE, CF]
    exact ⟨cf_lowerE G B f h.1, cf_lowerEs G B as h.2⟩
  | _, .thunk _, h => by simp [WS] at h
  | B, .force e, h => by
    simp only [WS] at h; simp only [lowerE, CF]; exact cf_lowerE G B e h
  | B, .ret e, h => by
    simp only [WS] at h; simp only [lowerE, CF]; exact cf_lowerE G B e h
  | _, .dup _, h => by simp [WS] at h
  | _, .drop _, h => by simp [WS] at h
theorem cf_lowerEs (G : List String) : ∀ (B : List String) (es : Exprs), WSs G B es → CFs (lowerEs B es)
  | _, .nil, _ => by simp [lowerEs, CFs]
  | B, .cons e es, h => by
    simp only [WSs] at h; simp only [lowerEs, CFs]
    exact ⟨cf_lowerE G B e h.1, cf_lowerEs G B es h.2⟩
theorem cf_lowerCs (G : List String) : ∀ (B : List String) (cs : Cases), WSc G B cs → CFc (lowerCs B cs)
  | _, .nil, _ => by simp [lowerCs, CFc]
  | B, .cons p b cs, h => by
    simp only [WSc] at h; simp only [lowerCs, CFc]
    exact ⟨cf_manage _ _ (cf_lowerE G _ b h.2.1), cf_lowerCs G B cs h.2.2⟩
end

mutual
theorem ok_lowerE (G : List String) (x : String) (hd : NotD x) :
    ∀ (B : List String) (e : Expr), WS G B e → x ∈ B → Ok x (lowerE B e)
  | _, .var _, _, _ => by simp [lowerE, Ok]
  | _, .tag _, _, _ => by simp [lowerE, Ok]
  | B, .tuple es, h, hx => by
    simp only [WS] at h; simp only [lowerE, Ok]; exact ok_lowerEs G x hd B es h hx
  | B, .letE y v b, h, hx => by
    simp only [WS] at h
    obtain ⟨hv, hb⟩ := h
    by_cases hy : y = "_"
    · subst hy
      simp only [lowerE, ↓reduceIte, Ok]
      exact ⟨by simp, ok_lowerE G x hd B v hv hx, ok_lowerE G x hd B b (ws_let_underscore hb) hx⟩
    · obtain ⟨hyB, _, hb'⟩ := ws_let_named hy hb
      have hyx : y ≠ x := fun e => hyB (e ▸ hx)
      simp only [lowerE, hy, ↓reduceIte, Ok]
      refine ⟨Or.inr hyx, ok_lowerE G x hd B v hv hx, ok_manage ?_ hd
        (ok_lowerE G x hd (y :: B) b hb' (List.mem_cons_of_mem _ hx))⟩
      simp only [List.mem_singleton]; exact Ne.symm hyx
  | B, .matchE v cs, h, hx => by
    simp only [WS] at h; simp only [lowerE, Ok]
    exact ⟨ok_lowerE G x hd B v h.1 hx, ok_lowerCs G x hd B cs h.2 hx⟩
  | _, .fn _ _, h, _ => by simp [WS] at h
  | B, .call f as, h, hx => by
    simp only [WS] at h; simp only [lowerE, Ok]
    exact ⟨ok_lowerE G x hd B f h.1 hx, ok_lowerEs G x hd B as h.2 hx⟩
  | _, .thunk _, h, _ => by simp [WS] at h
  | B, .force e, h, hx => by
    simp only [WS] at h; simp only [lowerE, Ok]; exact ok_lowerE G x hd B e h hx
  | B, .ret e, h, hx => by
    simp only [WS] at h; simp only [lowerE, Ok]; exact ok_lowerE G x hd B e h hx
  | _, .dup _, h, _ => by simp [WS] at h
  | _, .drop _, h, _ => by simp [WS] at h
theorem ok_lowerEs (G : List String) (x : String) (hd : NotD x) :
    ∀ (B : List String) (es : Exprs), WSs G B es → x ∈ B → OkEs x (lowerEs B es)
  | _, .nil, _, _ => by simp [lowerEs, OkEs]
  | B, .cons e es, h, hx => by
    simp only [WSs] at h; simp only [lowerEs, OkEs]
    exact ⟨ok_lowerE G x hd B e h.1 hx, ok_lowerEs G x hd B es h.2 hx⟩
theorem ok_lowerCs (G : List String) (x : String) (hd : NotD x) :
    ∀ (B : List String) (cs : Cases), WSc G B cs → x ∈ B → OkCs x (lowerCs B cs)
  | _, .nil, _, _ => by simp [lowerCs, OkCs]
  | B, .cons p b cs, h, hx => by
    simp only [WSc] at h
    obtain ⟨hp, hb, hcs⟩ := h
    have hxp : x ∉ p.names := fun hm => (hp x hm).2.1 hx
    simp only [lowerCs, OkCs]
    exact ⟨hxp, ok_manage hxp hd (ok_lowerE G x hd _ b hb (by simp [hx])),
      ok_lowerCs G x hd B cs hcs hx⟩
end

mutual
theorem unused_lowerE (G : List String) (x : String) (hG : x ∉ G) :
    ∀ (B : List String) (e : Expr), WS G B e → x ∉ B → chk x (lowerE B e) none = some none
  | B, .var y, h, hx => by
    simp only [WS] at h
    have hyx : y ≠ x := by
      rintro rfl
      rcases h with h | h
      · exact hx h
      · exact hG h
    simp [lowerE, chk, hyx]
  | _, .tag _, _, _ => by simp [lowerE, chk]
  | B, .tuple es, h, hx => by
    simp only [WS] at h; simp only [lowerE, chk]; exact unused_lowerEs G x hG B es h hx
  | B, .letE y v b, h, hx => by
    simp only [WS] at h
    obtain ⟨hv, hb⟩ := h
    have ev := unused_lowerE G x hG B v hv hx
    by_cases hy : y = "_"
    · subst hy
      have eb := unused_lowerE G x hG B b (ws_let_underscore hb) hx
      simp only [lowerE, ↓reduceIte, chk, ev, eb, Option.bind_some]
    · obtain ⟨hyB, hyd, hb'⟩ := ws_let_named hy hb
      by_cases hyx : y = x
      · subst hyx
        have hM := manage_self (names := [y]) (by simp) hy hyd
          (ok_lowerE G y hyd (y :: B) b hb' (List.mem_cons_self ..)) (cf_lowerE G (y :: B) b hb')
        simp only [lowerE, hy, ↓reduceIte, chk, ev, Option.bind_some, hM]
      · have hM : chk x (manage [y] (lowerE (y :: B) b)) none = some none := by
          rw [manage_pass (by simp only [List.mem_singleton]; exact Ne.symm hyx) (cf_lowerE G _ b hb')]
          exact unused_lowerE G x hG (y :: B) b hb'
            (by simp only [List.mem_cons, not_or]; exact ⟨Ne.symm hyx, hx⟩)
        simp only [lowerE, hy, hyx, ↓reduceIte, chk, ev, Option.bind_some, hM]
  | B, .matchE v cs, h, hx => by
    simp only [WS] at h
    have ev := unused_lowerE G x hG B v h.1 hx
    rcases unused_lowerCs G x hG B cs h.2 hx with ec | ec <;> simp [lowerE, chk, ev, ec]
  | _, .fn _ _, h, _ => by simp [WS] at h
  | B, .call f as, h, hx => by
    simp only [WS] at h
    have ef := unused_lowerE G x hG B f h.1 hx
    have ea := unused_lowerEs G x hG B as h.2 hx
    simp [lowerE, chk, ef, ea]
  | _, .thunk _, h, _ => by simp [WS] at h
  | B, .force e, h, hx => by
    simp only [WS] at h; simp only [lowerE, chk]; exact unused_lowerE G x hG B e h hx
  | B, .ret e, h, hx => by
    simp only [WS] at h; simp only [lowerE, chk]; exact unused_lowerE G x hG B e h hx
  | _, .dup _, h, _ => by simp [WS] at h
  | _, .drop _, h, _ => by simp [WS] at h
theorem unused_lowerEs (G : List String) (x : String) (hG : x ∉ G) :
    ∀ (B : List String) (es : Exprs), WSs G B es → x ∉ B → chks x (lowerEs B es) none = some none
  | _, .nil, _, _ => by simp [lowerEs, chks]
  | B, .cons e es, h, hx => by
    simp only [WSs] at h
    have ee := unused_lowerE G x hG B e h.1 hx
    have es' := unused_lowerEs G x hG B es h.2 hx
    simp [lowerEs, chks, ee, es']
theorem unused_lowerCs (G : List String) (x : String) (hG : x ∉ G) :
    ∀ (B : List String) (cs : Cases), WSc G B cs → x ∉ B →
      chkCs x (lowerCs B cs) none = some none ∨ chkCs x (lowerCs B cs) none = some (some none)
  | _, .nil, _, _ => by simp [lowerCs, chkCs]
  | B, .cons p b cs, h, hx => by
    simp only [WSc] at h
    obtain ⟨hp, hb, hcs⟩ := h
    have hbr : (if x ∈ p.names then
          (chk x (manage p.names (lowerE (p.names ++ B) b)) (some true)).bind
            (fun r => if r = some false then some none else none)
        else chk x (manage p.names (lowerE (p.names ++ B) b)) none) = some none := by
      by_cases hxp : x ∈ p.names
      · obtain ⟨hu, _, _, hdx⟩ := hp x hxp
        rw [if_pos hxp, manage_self hxp hu hdx (ok_lowerE G x hdx _ b hb (by simp [hxp]))
          (cf_lowerE G _ b hb)]
        simp
      · rw [if_neg hxp, manage_pass hxp (cf_lowerE G _ b hb)]
        exact unused_lowerE G x hG _ b hb (by simp [hxp, hx])
    right
    simp only [lowerCs, chkCs]
    rw [hbr]
    rcases unused_lowerCs G x hG B cs hcs hx with ec | ec <;> simp [ec]
end

/-! ## T1 -/

/-- **T1.** For a well-scoped, SSA, closure-free core LMIR body \`e\` with parameters \`Γ\` and
globals \`G\`, the inserted LTIR consumes every parameter and every local binder exactly once on
every path (checked by \`chk\`, the per-name formalisation of the TS exactly-once checker). -/
theorem lower_linear {G Γ : List String} {e : Expr}
    (hΓ : ∀ z ∈ Γ, z ≠ "_" ∧ NotD z) (h : WS G Γ e) : Linear G Γ (insert Γ e) := by
  intro x hG
  by_cases hx : x ∈ Γ
  · simp only [hx, ↓reduceIte, insert]
    obtain ⟨hu, hd⟩ := hΓ x hx
    exact manage_self hx hu hd (ok_lowerE G x hd Γ e h hx) (cf_lowerE G Γ e h)
  · simp only [hx, ↓reduceIte, insert]
    rw [manage_pass hx (cf_lowerE G Γ e h)]
    exact unused_lowerE G x hG Γ e h hx

end Lumo
