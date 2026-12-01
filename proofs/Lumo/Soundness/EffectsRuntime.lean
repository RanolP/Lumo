import Lumo.Soundness.Effects

namespace Lumo.Soundness.Effects

mutual
def Val.FrameFree : Val → Prop
  | .var _ | .pure _ | .cap _ _ _ => True
  | .tuple vs => Vals.FrameFree vs
  | .thunk c => FrameFree c
def Vals.FrameFree : List Val → Prop
  | [] => True
  | v :: vs => v.FrameFree ∧ Vals.FrameFree vs
def FrameFree : Comp → Prop
  | .pure _ => True
  | .ret v | .force v | .abort v | .abortAt _ v => v.FrameFree
  | .letE c b => FrameFree c ∧ FrameFree b
  | .fn _ _ b => FrameFree b
  | .app f vs => FrameFree f ∧ Vals.FrameFree vs
  | .handler _ cs => Clauses.FrameFree cs
  | .withE bs b => Bindings.FrameFree bs ∧ FrameFree b
  | .perform c _ vs => c.FrameFree ∧ Vals.FrameFree vs
  | .frame _ _ _ => False
def Clauses.FrameFree : List Clause → Prop
  | [] => True
  | .mk _ _ _ b :: cs => FrameFree b ∧ Clauses.FrameFree cs
def Bindings.FrameFree : List Binding → Prop
  | [] => True
  | .mk _ h :: bs => FrameFree h ∧ Bindings.FrameFree bs
end

def Clause.FrameFree : Clause → Prop
  | .mk _ _ _ b => Effects.FrameFree b

def Binding.FrameFree : Binding → Prop
  | .mk _ h => Effects.FrameFree h

mutual
def RuntimeOK : Comp → Prop
  | .pure _ => True
  | .ret v | .force v | .abort v | .abortAt _ v => v.FrameFree
  | .letE c b => RuntimeOK c ∧ FrameFree b
  | .fn _ _ b => FrameFree b
  | .app f vs => RuntimeOK f ∧ Vals.FrameFree vs
  | .handler _ cs => Clauses.FrameFree cs
  | .withE bs b => Bindings.RuntimeOK bs ∧ FrameFree b
  | .perform c _ vs => c.FrameFree ∧ Vals.FrameFree vs
  | .frame _ cs b => Clauses.FrameFree cs ∧ RuntimeOK b
def Bindings.RuntimeOK : List Binding → Prop
  | [] => True
  | .mk _ (.handler _ cs) :: bs => Clauses.FrameFree cs ∧ Bindings.RuntimeOK bs
  | .mk _ h :: bs => RuntimeOK h ∧ Bindings.FrameFree bs
end

mutual
theorem frameFree_runtimeOK (c : Comp) (h : FrameFree c) : RuntimeOK c := by
  cases c <;> simp only [FrameFree, RuntimeOK] at h ⊢
  case letE c b => exact ⟨frameFree_runtimeOK c h.1, h.2⟩
  case app c vs => exact ⟨frameFree_runtimeOK c h.1, h.2⟩
  case withE bs b => exact ⟨bindings_frameFree_runtimeOK bs h.1, h.2⟩
  all_goals assumption
theorem bindings_frameFree_runtimeOK (bs : List Binding) (h : Bindings.FrameFree bs) :
    Bindings.RuntimeOK bs := by
  cases bs with
  | nil => trivial
  | cons b bs =>
    cases b with
    | mk ns c =>
      obtain ⟨hc, hbs⟩ := h
      cases c <;> simp only [Bindings.RuntimeOK]
      case handler r cs => exact ⟨hc, bindings_frameFree_runtimeOK bs hbs⟩
      all_goals exact ⟨frameFree_runtimeOK _ hc, hbs⟩
end

mutual
theorem rename_frameFree_val (ρ : Nat → Nat) (v : Val) (h : v.FrameFree) :
    (v.rename ρ).FrameFree := by
  cases v with
  | var i => trivial
  | pure v => trivial
  | cap k a c => trivial
  | tuple vs => exact rename_frameFree_vals ρ vs h
  | thunk c => exact rename_frameFree_comp ρ c h
theorem rename_frameFree_vals (ρ : Nat → Nat) (vs : List Val) (h : Vals.FrameFree vs) :
    Vals.FrameFree (Vals.rename ρ vs) := by
  cases vs with
  | nil => trivial
  | cons v vs => exact ⟨rename_frameFree_val ρ v h.1, rename_frameFree_vals ρ vs h.2⟩
theorem rename_frameFree_comp (ρ : Nat → Nat) (c : Comp) (h : FrameFree c) :
    FrameFree (c.rename ρ) := by
  cases c with
  | pure c => trivial
  | ret v => exact rename_frameFree_val ρ v h
  | letE c b => exact ⟨rename_frameFree_comp ρ c h.1, rename_frameFree_comp (Core.upRen 1 ρ) b h.2⟩
  | force v => exact rename_frameFree_val ρ v h
  | fn es ts b => exact rename_frameFree_comp (Core.upRen ts.length ρ) b h
  | app c vs => exact ⟨rename_frameFree_comp ρ c h.1, rename_frameFree_vals ρ vs h.2⟩
  | handler r cs => exact rename_frameFree_clauses ρ cs h
  | withE bs b => exact ⟨rename_frameFree_bindings ρ bs h.1, rename_frameFree_comp (Core.upRen (Bindings.names bs).length ρ) b h.2⟩
  | perform v op vs => exact ⟨rename_frameFree_val ρ v h.1, rename_frameFree_vals ρ vs h.2⟩
  | abort v => exact rename_frameFree_val ρ v h
  | abortAt k v => exact rename_frameFree_val ρ v h
  | frame k cs b => exact False.elim h
theorem rename_frameFree_clauses (ρ : Nat → Nat) (cs : List Clause) (h : Clauses.FrameFree cs) :
    Clauses.FrameFree (Clauses.rename ρ cs) := by
  cases cs with
  | nil => trivial
  | cons c cs =>
    cases c with
    | mk a op ts b => exact ⟨rename_frameFree_comp (Core.upRen ts.length ρ) b h.1, rename_frameFree_clauses ρ cs h.2⟩
theorem rename_frameFree_bindings (ρ : Nat → Nat) (bs : List Binding) (h : Bindings.FrameFree bs) :
    Bindings.FrameFree (Bindings.rename ρ bs) := by
  cases bs with
  | nil => trivial
  | cons b bs =>
    cases b with
    | mk ns c => exact ⟨rename_frameFree_comp ρ c h.1, rename_frameFree_bindings ρ bs h.2⟩
end

mutual
theorem labelAbort_frameFree_val (l : Nat) (v : Val) (h : v.FrameFree) :
    (v.labelAbort l).FrameFree := by
  cases v with
  | var i => trivial
  | pure v => trivial
  | cap k a c => trivial
  | tuple vs => exact labelAbort_frameFree_vals l vs h
  | thunk c => exact labelAbort_frameFree_comp l c h
theorem labelAbort_frameFree_vals (l : Nat) (vs : List Val) (h : Vals.FrameFree vs) :
    Vals.FrameFree (Vals.labelAbort l vs) := by
  cases vs with
  | nil => trivial
  | cons v vs => exact ⟨labelAbort_frameFree_val l v h.1, labelAbort_frameFree_vals l vs h.2⟩
theorem labelAbort_frameFree_comp (l : Nat) (c : Comp) (h : FrameFree c) :
    FrameFree (c.labelAbort l) := by
  cases c with
  | pure c => trivial
  | ret v => exact labelAbort_frameFree_val l v h
  | letE c b => exact ⟨labelAbort_frameFree_comp l c h.1, labelAbort_frameFree_comp l b h.2⟩
  | force v => exact labelAbort_frameFree_val l v h
  | fn es ts b => exact labelAbort_frameFree_comp l b h
  | app c vs => exact ⟨labelAbort_frameFree_comp l c h.1, labelAbort_frameFree_vals l vs h.2⟩
  | handler r cs => exact h
  | withE bs b => exact ⟨labelAbort_frameFree_bindings l bs h.1, labelAbort_frameFree_comp l b h.2⟩
  | perform v op vs => exact ⟨labelAbort_frameFree_val l v h.1, labelAbort_frameFree_vals l vs h.2⟩
  | abort v => exact labelAbort_frameFree_val l v h
  | abortAt k v => exact labelAbort_frameFree_val l v h
  | frame k cs b => exact False.elim h
theorem labelAbort_frameFree_clauses (l : Nat) (cs : List Clause) (h : Clauses.FrameFree cs) :
    Clauses.FrameFree (Clauses.labelAbort l cs) := by
  cases cs with
  | nil => trivial
  | cons c cs =>
    cases c with
    | mk a op ts b => exact ⟨labelAbort_frameFree_comp l b h.1, labelAbort_frameFree_clauses l cs h.2⟩
theorem labelAbort_frameFree_bindings (l : Nat) (bs : List Binding) (h : Bindings.FrameFree bs) :
    Bindings.FrameFree (Bindings.labelAbort l bs) := by
  cases bs with
  | nil => trivial
  | cons b bs =>
    cases b with
    | mk ns c => exact ⟨labelAbort_frameFree_comp l c h.1, labelAbort_frameFree_bindings l bs h.2⟩
end

theorem upSubst_frameFree (hσ : ∀ i, (σ i).FrameFree) (n i : Nat) :
    (upSubst n σ i).FrameFree := by
  simp only [upSubst]
  split
  · trivial
  · exact rename_frameFree_val _ _ (hσ _)

mutual
theorem subst_frameFree_val (σ : Nat → Val) (hσ : ∀ i, (σ i).FrameFree) (v : Val) (h : v.FrameFree) :
    (v.subst σ).FrameFree := by
  cases v with
  | var i => exact hσ i
  | pure v => trivial
  | cap k a c => trivial
  | tuple vs => exact subst_frameFree_vals σ hσ vs h
  | thunk c => exact subst_frameFree_comp σ hσ c h
theorem subst_frameFree_vals (σ : Nat → Val) (hσ : ∀ i, (σ i).FrameFree) (vs : List Val) (h : Vals.FrameFree vs) :
    Vals.FrameFree (Vals.subst σ vs) := by
  cases vs with
  | nil => trivial
  | cons v vs => exact ⟨subst_frameFree_val σ hσ v h.1, subst_frameFree_vals σ hσ vs h.2⟩
theorem subst_frameFree_comp (σ : Nat → Val) (hσ : ∀ i, (σ i).FrameFree) (c : Comp) (h : FrameFree c) :
    FrameFree (c.subst σ) := by
  cases c with
  | pure c => trivial
  | ret v => exact subst_frameFree_val σ hσ v h
  | letE c b => exact ⟨subst_frameFree_comp σ hσ c h.1, subst_frameFree_comp (upSubst 1 σ) (upSubst_frameFree hσ _) b h.2⟩
  | force v => exact subst_frameFree_val σ hσ v h
  | fn es ts b => exact subst_frameFree_comp (upSubst ts.length σ) (upSubst_frameFree hσ _) b h
  | app c vs => exact ⟨subst_frameFree_comp σ hσ c h.1, subst_frameFree_vals σ hσ vs h.2⟩
  | handler r cs => exact subst_frameFree_clauses σ hσ cs h
  | withE bs b => exact ⟨subst_frameFree_bindings σ hσ bs h.1, subst_frameFree_comp (upSubst (Bindings.names bs).length σ) (upSubst_frameFree hσ _) b h.2⟩
  | perform v op vs => exact ⟨subst_frameFree_val σ hσ v h.1, subst_frameFree_vals σ hσ vs h.2⟩
  | abort v => exact subst_frameFree_val σ hσ v h
  | abortAt k v => exact subst_frameFree_val σ hσ v h
  | frame k cs b => exact False.elim h
theorem subst_frameFree_clauses (σ : Nat → Val) (hσ : ∀ i, (σ i).FrameFree) (cs : List Clause) (h : Clauses.FrameFree cs) :
    Clauses.FrameFree (Clauses.subst σ cs) := by
  cases cs with
  | nil => trivial
  | cons c cs =>
    cases c with
    | mk a op ts b => exact ⟨subst_frameFree_comp (upSubst ts.length σ) (upSubst_frameFree hσ _) b h.1, subst_frameFree_clauses σ hσ cs h.2⟩
theorem subst_frameFree_bindings (σ : Nat → Val) (hσ : ∀ i, (σ i).FrameFree) (bs : List Binding) (h : Bindings.FrameFree bs) :
    Bindings.FrameFree (Bindings.subst σ bs) := by
  cases bs with
  | nil => trivial
  | cons b bs =>
    cases b with
    | mk ns c => exact ⟨subst_frameFree_comp σ hσ c h.1, subst_frameFree_bindings σ hσ bs h.2⟩
end

theorem vals_frameFree_mem (h : Vals.FrameFree vs) (hv : v ∈ vs) : v.FrameFree := by
  induction vs with
  | nil => cases hv
  | cons w vs ih =>
    rcases List.mem_cons.mp hv with rfl | hv
    · exact h.1
    · exact ih h.2 hv

theorem instantiate_frameFree (h : FrameFree b) (hs : Vals.FrameFree vs) :
    FrameFree (instantiate b vs) := by
  apply subst_frameFree_comp _ _ _ h
  intro i
  cases hi : vs[i]? with
  | none => trivial
  | some v =>
    simpa only [hi, Option.getD_some] using
      vals_frameFree_mem hs (List.mem_of_getElem? hi)

theorem clauses_frameFree_append (cs ds : List Clause) :
    Clauses.FrameFree (cs ++ ds) ↔ Clauses.FrameFree cs ∧ Clauses.FrameFree ds := by
  induction cs with
  | nil => simp [Clauses.FrameFree]
  | cons c cs ih => cases c; simp [Clauses.FrameFree, ih, and_assoc]

theorem bindings_frameFree_append (bs ds : List Binding) :
    Bindings.FrameFree (bs ++ ds) ↔ Bindings.FrameFree bs ∧ Bindings.FrameFree ds := by
  induction bs with
  | nil => simp [Bindings.FrameFree]
  | cons b bs ih => cases b; simp [Bindings.FrameFree, ih, and_assoc]

theorem installClause_frameFree (h : c.FrameFree) :
    Clauses.FrameFree (installClause l ns c) := by
  cases c with
  | mk cap op ts b =>
    induction ns with
    | nil => trivial
    | cons n ns ih =>
      cases n with
      | mk a c =>
        by_cases hc : c = cap
        · simpa only [installClause, List.filterMap_cons, hc, ↓reduceIte, Clauses.FrameFree] using
            And.intro (labelAbort_frameFree_comp l b h) ih
        · simpa only [installClause, List.filterMap_cons, hc, ↓reduceIte, Clauses.FrameFree] using ih

theorem install_frameFree (h : Clauses.FrameFree cs) :
    Clauses.FrameFree (install l ns cs) := by
  induction cs with
  | nil => trivial
  | cons c cs ih =>
    cases c
    apply (clauses_frameFree_append _ _).mpr
    exact ⟨installClause_frameFree h.1, ih h.2⟩

theorem ready_frameFree (h : Ready l bs cs) (hr : Bindings.RuntimeOK bs) :
    Clauses.FrameFree cs := by
  induction h with
  | nil => trivial
  | cons h ih =>
    exact (clauses_frameFree_append _ _).mpr ⟨install_frameFree hr.1, ih hr.2⟩

theorem capValues_frameFree (l : Nat) (ns : List (String × String)) :
    Vals.FrameFree (capValues l ns) := by
  induction ns with
  | nil => trivial
  | cons p ns ih => cases p; exact ⟨True.intro, ih⟩

def Context.FrameFree : Context → Prop
  | .hole => True
  | .letE e b => e.FrameFree ∧ Effects.FrameFree b
  | .app e vs => e.FrameFree ∧ Vals.FrameFree vs
  | .frame _ cs e => Clauses.FrameFree cs ∧ e.FrameFree
  | .binding done _ e rest b =>
      Bindings.FrameFree done ∧ e.FrameFree ∧ Bindings.FrameFree rest ∧ Effects.FrameFree b

theorem done_runtimeOK (h : HandlersDone done) (bs : List Binding) :
    Bindings.RuntimeOK (done ++ bs) ↔ Bindings.FrameFree done ∧ Bindings.RuntimeOK bs := by
  induction done with
  | nil => simp [Bindings.FrameFree]
  | cons d done ih =>
    obtain ⟨ns, r, cs, rfl⟩ := h d (by simp)
    have ht : HandlersDone done := fun d hd => h d (by simp [hd])
    simp only [List.cons_append, Bindings.RuntimeOK, Bindings.FrameFree, FrameFree,
      ih ht, and_assoc]

theorem runtime_bindings_cons (h : RuntimeOK c) (hs : Bindings.FrameFree bs) :
    Bindings.RuntimeOK (.mk ns c :: bs) := by
  cases c <;> simp only [Bindings.RuntimeOK]
  case handler r cs => exact ⟨h, bindings_frameFree_runtimeOK bs hs⟩
  all_goals exact ⟨h, hs⟩

theorem context_runtimeOK (ha : Active e) (he : e.FrameFree) (hc : RuntimeOK c) :
    RuntimeOK (e.plug c) := by
  induction ha with
  | hole => exact hc
  | letE h ih => exact ⟨ih he.1, he.2⟩
  | app h ih => exact ⟨ih he.1, he.2⟩
  | frame h ih => exact ⟨he.1, ih he.2⟩
  | binding hd h ih =>
    exact ⟨(done_runtimeOK hd _).mpr
      ⟨he.1, runtime_bindings_cons (ih he.2.1) he.2.2.1⟩, he.2.2.2⟩

theorem context_runtimeOK_inv (ha : Active e) (hn : ¬ Terminal c)
    (h : RuntimeOK (e.plug c)) : e.FrameFree ∧ RuntimeOK c := by
  induction ha with
  | hole => exact ⟨True.intro, h⟩
  | letE ha ih =>
    obtain ⟨he, hc⟩ := ih h.1
    exact ⟨⟨he, h.2⟩, hc⟩
  | app ha ih =>
    obtain ⟨he, hc⟩ := ih h.1
    exact ⟨⟨he, h.2⟩, hc⟩
  | frame ha ih =>
    obtain ⟨he, hc⟩ := ih h.2
    exact ⟨⟨h.1, he⟩, hc⟩
  | @binding done e ns rest b hd ha ih =>
    obtain ⟨hdone, htail⟩ := (done_runtimeOK hd _).mp h.1
    have nonhandler : ∀ r cs, e.plug c ≠ .handler r cs := by
      intro r cs eq
      cases e <;> simp only [Context.plug] at eq
      all_goals cases eq
      exact hn Terminal.handler
    have ht : RuntimeOK (e.plug c) ∧ Bindings.FrameFree rest := by
      generalize hh : e.plug c = d at *
      cases d <;> simp only [Bindings.RuntimeOK] at htail
      case handler r cs => exact False.elim (nonhandler r cs rfl)
      all_goals exact htail
    obtain ⟨he, hc⟩ := ih ht.1
    exact ⟨⟨hdone, he, ht.2, h.2⟩, hc⟩

theorem step_nonterminal (h : Step allocated c c') : ¬ Terminal c := by
  induction h with
  | context ha hs ih =>
    intro ht
    cases ha <;> simp only [Context.plug] at ht
    case hole => exact ih ht
    all_goals cases ht
  | _ => intro ht; cases ht

theorem clauses_frameFree_body (h : Clauses.FrameFree cs)
    (hm : Clause.mk a op ts b ∈ cs) : FrameFree b := by
  induction cs with
  | nil => cases hm
  | cons c cs ih =>
    cases c
    rcases List.mem_cons.mp hm with heq | hm
    · cases heq; exact h.1
    · exact ih h.2 hm

theorem runtimeOK_step (hs : Step allocated c c') (h : RuntimeOK c) : RuntimeOK c' := by
  induction hs with
  | pure => trivial
  | pureReturn => trivial
  | letReturn => exact frameFree_runtimeOK _ (instantiate_frameFree h.2 ⟨h.1, True.intro⟩)
  | forceThunk => exact frameFree_runtimeOK _ h
  | beta => exact frameFree_runtimeOK _ (instantiate_frameFree h.1 h.2)
  | destructure hf hfresh hr =>
    exact ⟨ready_frameFree hr h.1,
      frameFree_runtimeOK _ (instantiate_frameFree h.2 (capValues_frameFree _ _))⟩
  | perform ha hm hlen =>
    obtain ⟨he, hv⟩ := context_runtimeOK_inv ha (by intro ht; cases ht) h.2
    exact ⟨h.1, context_runtimeOK ha he
      (frameFree_runtimeOK _ (instantiate_frameFree (clauses_frameFree_body h.1 hm) hv.2))⟩
  | withReturn => exact h.2
  | abort ha =>
    exact (context_runtimeOK_inv ha (by intro ht; cases ht) h.2).2
  | context ha hs ih =>
    obtain ⟨he, hc⟩ := context_runtimeOK_inv ha (step_nonterminal hs) h
    exact context_runtimeOK ha he (ih hc)

end Lumo.Soundness.Effects
