import Lumo.Soundness.UnifiedInfer

set_option linter.unusedSimpArgs false
set_option linter.unusedSectionVars false

/-! Completeness of inference: a typed frame-free computation is inferred, and the inferred
head type and locality widen to the derived ones. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/-! Suffixes, shortest first. -/

theorem mem_tailsUp : ∀ {s m : Scope}, m ∈ Scope.tailsUp s ↔ m <:+ s
  | [], m => by simp [Scope.tailsUp]
  | r :: s, m => by
    simp only [Scope.tailsUp, List.mem_append, mem_tailsUp, List.mem_singleton, List.suffix_cons_iff]
    exact Or.comm

theorem tailsUp_pairwise : ∀ s : Scope, (Scope.tailsUp s).Pairwise (fun a b => a.length < b.length)
  | [] => by simp [Scope.tailsUp]
  | r :: s => by
    simp only [Scope.tailsUp, List.pairwise_append, List.pairwise_singleton, List.mem_singleton,
      forall_eq, List.length_cons, true_and]
    refine ⟨tailsUp_pairwise s, fun a ha => ?_⟩
    have := (mem_tailsUp.mp ha).length_le
    omega

theorem findSome?_first {α β : Type} {R : α → α → Prop} {f : α → Option β} :
    ∀ {l : List α}, l.Pairwise R → ∀ {x}, x ∈ l → (f x).isSome →
      ∃ y ∈ l, l.findSome? f = f y ∧ (f y).isSome ∧ (y = x ∨ R y x)
  | [], _, _, hx, _ => by cases hx
  | a :: l, hp, x, hx, hf => by
    rw [List.pairwise_cons] at hp
    rcases h : f a with _ | b
    · have hxa : x ≠ a := by rintro rfl; simp [h] at hf
      have hxl : x ∈ l := (List.mem_cons.mp hx).resolve_left hxa
      obtain ⟨y, hy, h1, h2, h3⟩ := findSome?_first hp.2 hxl hf
      exact ⟨y, .tail _ hy, by rw [List.findSome?_cons, h]; exact h1, h2, h3⟩
    · refine ⟨a, List.mem_cons_self, by rw [List.findSome?_cons, h], by simp [h], ?_⟩
      rcases List.mem_cons.mp hx with rfl | hxl
      · exact .inl rfl
      · exact .inr (hp.1 x hxl)

theorem find?_first {α : Type} {R : α → α → Prop} {p : α → Bool} :
    ∀ {l : List α}, l.Pairwise R → ∀ {x}, x ∈ l → p x = true →
      ∃ y ∈ l, l.find? p = some y ∧ p y = true ∧ (y = x ∨ R y x)
  | [], _, _, hx, _ => by cases hx
  | a :: l, hp, x, hx, hf => by
    rw [List.pairwise_cons] at hp
    by_cases h : p a = true
    · refine ⟨a, List.mem_cons_self, by rw [List.find?_cons, h], h, ?_⟩
      rcases List.mem_cons.mp hx with rfl | hxl
      · exact .inl rfl
      · exact .inr (hp.1 x hxl)
    · have hxa : x ≠ a := by rintro rfl; exact h hf
      have hxl : x ∈ l := (List.mem_cons.mp hx).resolve_left hxa
      obtain ⟨y, hy, h1, h2, h3⟩ := find?_first hp.2 hxl hf
      exact ⟨y, .tail _ hy, by rw [List.find?_cons]; simp [h]; exact h1, h2, h3⟩

theorem suffix_of_first (hy : y <:+ s) (hm : m <:+ s) (h : y = m ∨ y.length < m.length) : y <:+ m := by
  rcases h with rfl | h
  · exact List.suffix_refl _
  · exact List.suffix_of_suffix_length_le hy hm (by omega)

/-- Trying the suffixes shortest first finds one at least as short as any that works. -/
theorem tails_findSome {β : Type} {f : Scope → Option β} (hm : m <:+ s) (hf : (f m).isSome) :
    ∃ m', (Scope.tailsUp s).findSome? f = f m' ∧ (f m').isSome ∧ m' <:+ m ∧ m' <:+ s := by
  obtain ⟨y, hy, h1, h2, h3⟩ := findSome?_first (tailsUp_pairwise s) (mem_tailsUp.mpr hm) hf
  have hy' := mem_tailsUp.mp hy
  exact ⟨y, h1, h2, suffix_of_first hy' hm h3, hy'⟩

theorem pick_complete {α : Type} {ok : Scope → Bool} {mk : Scope → α} (hm : m <:+ s) (hok : ok m = true) :
    ∃ m', pick s ok mk = some (mk m') ∧ ok m' = true ∧ m' <:+ m ∧ m' <:+ s := by
  obtain ⟨y, hy, h1, h2, h3⟩ := find?_first (tailsUp_pairwise s) (mem_tailsUp.mpr hm) hok
  have hy' := mem_tailsUp.mp hy
  exact ⟨y, by simp [pick, h1], h2, suffix_of_first hy' hm h3, hy'⟩

/-! The principal capability, recursive type, and forced computation of a value type. -/

theorem thunkOf_sub : ∀ (a : VTy), subV a (.thunk r) = true → ∃ q, a.thunkOf = some q ∧ SubC q r
  | .bot_v, _ => ⟨.bot_c, rfl, .bot_c⟩
  | .union a b, h => by
    rw [subV_union, Bool.and_eq_true] at h
    obtain ⟨q1, h1, s1⟩ := thunkOf_sub a h.1
    obtain ⟨q2, h2, s2⟩ := thunkOf_sub b h.2
    obtain ⟨j, hj, sj⟩ := joinC_lub s1 s2
    exact ⟨j, by simp [VTy.thunkOf, h1, h2, hj], sj⟩
  | .thunk q, h => ⟨q, rfl, subC_sound (by simpa [subV] using h)⟩
  | .tag _, h | .tuple _, h | .var _, h | .mu _ _, h | .cap _, h => by simp [subV, VTy.eqb] at h

theorem thunkOf_sound : ∀ (a : VTy) {q : CTy}, a.thunkOf = some q → SubV a (.thunk q)
  | .bot_v, _, h => by cases h; exact .bot_v
  | .union a b, q, h => by
    simp only [VTy.thunkOf] at h
    rcases h1 : a.thunkOf with _ | q1 <;> rcases h2 : b.thunkOf with _ | q2 <;> simp only [h1, h2] at h
    · cases h
    · cases h
    · cases h
    · have hb := lattice_bounds.2.2.2.2.1 q1 q2 q h
      exact .unionElim (.trans (thunkOf_sound a h1) (.thunk hb.1)) (.trans (thunkOf_sound b h2) (.thunk hb.2))
  | .thunk _, _, h => by cases h; exact .refl
  | .tag _, _, h | .tuple _, _, h | .var _, _, h | .mu _ _, _, h | .cap _, _, h => by
    simp [VTy.thunkOf] at h

/-- `SubV a (mu x t)`: `a` unrolls to the same body, or `a` holds no `mu` and unrolls to `bot_v`. -/
theorem muOf_sub : ∀ (a : VTy), subV a (.mu x t) = true →
    a.muOf = some (x, t) ∨ (a.muOf = some ("", .bot_v) ∧ SubV a (.mu "" .bot_v))
  | .bot_v, _ => .inr ⟨rfl, .bot_v⟩
  | .union a b, h => by
    rw [subV_union, Bool.and_eq_true] at h
    have ha := muOf_sub a h.1
    have hb := muOf_sub b h.2
    simp only [VTy.muOf]
    rcases ha with ha | ⟨ha, sa⟩
    · rcases hb with hb | ⟨hb, _⟩
      · simp only [ha, hb]; split <;> simp_all
      · simp only [ha, hb]; split <;> simp_all
    · rcases hb with hb | ⟨hb, sb⟩
      · simp only [ha, hb]; simp
      · simp only [ha, hb, ↓reduceIte]; exact .inr ⟨trivial, .unionElim sa sb⟩
  | .mu y u, h => by
    have := (VTy.eqb_iff _ _).mp (by simpa [subV] using h)
    cases this; exact .inl rfl
  | .tag _, h | .tuple _, h | .var _, h | .thunk _, h | .cap _, h => by simp [subV, VTy.eqb] at h

/-- `SubV a (cap c)`: `a` stands for `c`, or for no capability. -/
theorem capOf_sub : ∀ (a : VTy), subV a (.cap c) = true →
    a.capOf = some (some c) ∨ (a.capOf = some none ∧ SubV a .bot_v)
  | .bot_v, _ => .inr ⟨rfl, .refl⟩
  | .union a b, h => by
    rw [subV_union, Bool.and_eq_true] at h
    have ha := capOf_sub a h.1
    have hb := capOf_sub b h.2
    simp only [VTy.capOf]
    rcases ha with ha | ⟨ha, sa⟩ <;> rcases hb with hb | ⟨hb, sb⟩ <;> simp only [ha, hb]
    · simp
    · simp
    · simp
    · exact .inr ⟨trivial, .unionElim sa sb⟩
  | .cap d, h => by
    have := (VTy.eqb_iff _ _).mp (by simpa [subV] using h)
    cases this; exact .inl rfl
  | .tag _, h | .tuple _, h | .var _, h | .thunk _, h | .mu _ _, h => by simp [subV, VTy.eqb] at h

theorem capOf_bot : ∀ (a : VTy), subV a .bot_v = true → a.capOf = some none
  | .bot_v, _ => rfl
  | .union a b, h => by
    rw [subV_union, Bool.and_eq_true] at h
    simp [VTy.capOf, capOf_bot a h.1, capOf_bot b h.2]
  | .tag _, h | .tuple _, h | .var _, h | .thunk _, h | .mu _ _, h | .cap _, h => by
    simp [subV, VTy.eqb] at h

theorem capOf_sound : ∀ (a : VTy) {k : Option CapRef}, a.capOf = some k →
    SubV a (match k with | some c => .cap c | none => .bot_v)
  | .bot_v, _, h => by cases h; exact .refl
  | .cap _, _, h => by cases h; exact .refl
  | .union a b, k, h => by
    simp only [VTy.capOf] at h
    rcases h1 : a.capOf with _ | _ | c1 <;> rcases h2 : b.capOf with _ | _ | c2 <;> simp only [h1, h2] at h
    all_goals first
      | (cases h; done)
      | (have s1 := capOf_sound a h1; have s2 := capOf_sound b h2
         simp only at s1 s2
         first
         | (cases h; exact .unionElim s1 s2)
         | (cases h; exact .unionElim (.trans s1 .bot_v) s2)
         | (cases h; exact .unionElim s1 (.trans s2 .bot_v))
         | (split at h
            · rename_i he; cases h; subst he; exact .unionElim s1 s2
            · cases h))
  | .tag _, _, h | .tuple _, _, h | .var _, _, h | .thunk _, _, h | .mu _ _, _, h => by
    simp [VTy.capOf] at h

theorem capOf_wf : ∀ (a : VTy) {c : CapRef}, a.capOf = some (some c) → VWF m B a →
    Resource.capability c ∈ m
  | .cap _, _, h, hw => by cases h; cases hw; assumption
  | .union a b, c, h, hw => by
    cases hw with
    | union wa wb =>
      simp only [VTy.capOf] at h
      rcases h1 : a.capOf with _ | _ | c1 <;> rcases h2 : b.capOf with _ | _ | c2 <;> simp only [h1, h2] at h
      all_goals first
        | (cases h; done)
        | (cases h; exact capOf_wf b h2 wb)
        | (cases h; exact capOf_wf a h1 wa)
        | (split at h
           · cases h; exact capOf_wf a h1 wa
           · cases h)
  | .bot_v, _, h, _ | .tag _, _, h, _ | .tuple _, _, h, _ | .var _, _, h, _ | .thunk _, _, h, _
  | .mu _ _, _, h, _ => by simp [VTy.capOf] at h

/-! Meets and joins of types formed in a scope are formed there. -/

theorem joinV_wf (ha : VWF m B a) (hb : VWF m B b) : VWF m B (joinV a b) := by
  unfold joinV; split
  · exact hb
  · split
    · exact ha
    · exact .union ha hb

theorem joinVs_wf : ∀ {as bs us : List VTy}, joinVs as bs = some us → VWFs m B as → VWFs m B bs → VWFs m B us
  | [], [], _, h, _, _ => by cases h; exact .nil
  | a :: as, b :: bs, us, h, ha, hb => by
    simp only [joinVs] at h
    obtain ⟨us', h1, rfl⟩ := Option.map_eq_some_iff.mp h
    cases ha with | cons ha has => cases hb with | cons hb hbs =>
      exact .cons (joinV_wf ha hb) (joinVs_wf h1 has hbs)
  | [], _ :: _, _, h, _, _ | _ :: _, [], _, h, _, _ => by simp [joinVs] at h

theorem lattice_wf :
    (∀ a b : VTy, ∀ m B, VWF m B a → VWF m B b → VWF m B (meetV a b)) ∧
    (∀ a b : CTy, ∀ m B, CWF m B a → CWF m B b → CWF m B (meetC a b)) ∧
    (∀ as bs ms, meetFields as bs = some ms → ∀ m B, TypeFieldsWF m B as → TypeFieldsWF m B bs →
      TypeFieldsWF m B ms) ∧
    (∀ as bs ms, joinCs as bs = some ms → ∀ m B, CWFs m B as → CWFs m B bs → CWFs m B ms) ∧
    (∀ a b j, joinC a b = some j → ∀ m B, CWF m B a → CWF m B b → CWF m B j) ∧
    (∀ as bs ms, joinFields as bs = some ms → ∀ m B, TypeFieldsWF m B as → TypeFieldsWF m B bs →
      TypeFieldsWF m B ms) ∧
    (∀ as bs ms, meetCs as bs = some ms → ∀ m B, CWFs m B as → CWFs m B bs → CWFs m B ms) ∧
    (∀ as bs ms, meetVs as bs = some ms → ∀ m B, VWFs m B as → VWFs m B bs → VWFs m B ms) := by
  apply meetV.mutual_induct
    (motive1 := fun a b => ∀ m B, VWF m B a → VWF m B b → VWF m B (meetV a b))
    (motive2 := fun a b => ∀ m B, CWF m B a → CWF m B b → CWF m B (meetC a b))
    (motive3 := fun as bs => ∀ ms, meetFields as bs = some ms → ∀ m B, TypeFieldsWF m B as →
      TypeFieldsWF m B bs → TypeFieldsWF m B ms)
    (motive4 := fun as bs => ∀ ms, joinCs as bs = some ms → ∀ m B, CWFs m B as → CWFs m B bs → CWFs m B ms)
    (motive5 := fun a b => ∀ j, joinC a b = some j → ∀ m B, CWF m B a → CWF m B b → CWF m B j)
    (motive6 := fun as bs => ∀ ms, joinFields as bs = some ms → ∀ m B, TypeFieldsWF m B as →
      TypeFieldsWF m B bs → TypeFieldsWF m B ms)
    (motive7 := fun as bs => ∀ ms, meetCs as bs = some ms → ∀ m B, CWFs m B as → CWFs m B bs → CWFs m B ms)
    (motive8 := fun as bs => ∀ ms, meetVs as bs = some ms → ∀ m B, VWFs m B as → VWFs m B bs → VWFs m B ms)
  -- meetV
  · intro x m B _ _; rw [meetV]; exact .bot_v
  · intro a1 a2 b ih1 ih2 m B ha hb; rw [meetV]
    cases ha with | union h1 h2 => exact joinV_wf (ih1 m B h1 hb) (ih2 m B h2 hb)
  · intro a b1 b2 hn hu ih1 ih2 m B ha hb; rw [meetV] <;> try assumption
    cases hb with | union h1 h2 => exact joinV_wf (ih1 m B ha h1) (ih2 m B ha h2)
  · intro as bs ms h ih m B ha hb; rw [meetV]; simp only [h]
    cases ha with | tuple ha => cases hb with | tuple hb => exact .tuple (ih ms h m B ha hb)
  · intro as bs h _ m B _ _; rw [meetV]; simp only [h]; exact .bot_v
  · intro r q ih m B ha hb; rw [meetV]
    cases ha with | thunk ha => cases hb with | thunk hb => exact .thunk (ih m B ha hb)
  · intro b _ _ _ _ _ m B ha _; rw [meetV] <;> try assumption
    simp only [↓reduceIte]; exact ha
  · intro a b _ _ _ _ _ hne m B _ _; rw [meetV] <;> try assumption
    simp only [hne, ↓reduceIte]; exact .bot_v
  -- meetC
  · intro x m B _ _; rw [meetC]; exact .bot_c
  · intro a b ih m B ha hb; rw [meetC]
    cases ha with | ret ha => cases hb with | ret hb => exact .ret (ih m B ha hb)
  · intro es vs cs r fs ws ds q us ks hks hus ihcs ihr m B ha hb
    rw [meetC]; simp only [hus, hks]
    cases ha with | fn e1 v1 c1 r1 => cases hb with | fn e2 v2 c2 r2 =>
      exact .fn (fun c hc => e1 c ((inter_incl es fs).1 c hc)) (joinVs_wf hus v1 v2)
        (ihcs ks hks m B c1 c2) (ihr m B r1 r2)
  · intro es vs cs r fs ws ds q hno _ m B _ _
    rw [meetC]
    rcases h1 : joinVs vs ws with _ | us <;> rcases h2 : joinCs cs ds with _ | ks <;>
      first | exact (hno _ _ h1 h2).elim | exact .bot_c
  · intro fs gs ms h ih m B ha hb; rw [meetC]; simp only [h]
    cases ha with | bundle ha hn => cases hb with | bundle hb _ =>
      refine .bundle (ih ms h m B ha hb) ?_
      rw [SubFields.tags (lattice_bounds.2.2.1 fs gs ms h).1]; exact hn
  · intro fs gs h _ m B _ _; rw [meetC]; simp only [h]; exact .bot_c
  · intro r cs q ds hc m B ha _
    obtain ⟨rfl, hp⟩ := hc
    rw [meetC, if_pos ⟨rfl, hp⟩]; exact ha
  · intro r cs q ds hc m B _ _; rw [meetC, if_neg hc]; exact .bot_c
  · intro x y _ _ _ _ _ m B _ _; rw [meetC] <;> try assumption
    exact .bot_c
  -- meetFields
  · intro ms h; rw [meetFields] at h; cases h; intros; exact .nil
  · intro a as u b bs ms hms ihas iha ms' h m B ha hb
    rw [meetFields] at h; simp only [↓reduceIte, hms, Option.some.injEq] at h; subst h
    cases ha with | cons ha has => cases hb with | cons hb hbs =>
      exact .cons (iha m B ha hb) (ihas ms hms m B has hbs)
  · intro a as u b bs hno _ ms' h
    rw [meetFields] at h; simp only [↓reduceIte, hno, reduceCtorEq] at h
  · intro t a as u b bs hne ms h; rw [meetFields] at h; simp only [hne, ↓reduceIte, reduceCtorEq] at h
  · intro x y _ _ ms h; rw [meetFields] at h <;> try assumption
    cases h
  -- joinCs
  · intro ms h; rw [joinCs] at h; cases h; intros; exact .nil
  · intro a as b bs m ms hms hm iha ihas ms' h m' B ha hb
    rw [joinCs] at h; simp only [hm, hms, Option.some.injEq] at h; subst h
    cases ha with | cons ha has => cases hb with | cons hb hbs =>
      exact .cons (iha m hm m' B ha hb) (ihas ms hms m' B has hbs)
  · intro a as b bs hno _ _ ms' h
    rw [joinCs] at h; split at h
    · exact (hno _ _ ‹_› ‹_›).elim
    · cases h
  · intro x y _ _ ms h; rw [joinCs] at h <;> try assumption
    cases h
  -- joinC
  · intro b m h; rw [joinC] at h; cases h; intro _ _ _ hb; exact hb
  · intro a _ m h; rw [joinC] at h <;> try assumption
    cases h; intro _ _ ha _; exact ha
  · intro a b m hm; rw [joinC] at hm; cases hm; intro m B ha hb
    cases ha with | ret ha => cases hb with | ret hb => exact .ret (joinV_wf ha hb)
  · intro es vs cs r fs ws ds q us ks m hm hks hus ihvs ihcs ihr m' h
    rw [joinC] at h; simp only [hus, hks, hm, Option.some.injEq] at h; subst h
    intro m' B ha hb
    cases ha with | fn e1 v1 c1 r1 => cases hb with | fn e2 v2 c2 r2 =>
      refine .fn (fun c hc => ?_) (ihvs us hus m' B v1 v2) (ihcs ks hks m' B c1 c2) (ihr m hm m' B r1 r2)
      rcases List.mem_append.mp hc with hc | hc
      · exact e1 c hc
      · exact e2 c hc
  · intro es vs cs r fs ws ds q hno _ _ _ m' h
    rw [joinC] at h; split at h
    · exact (hno _ _ _ ‹_› ‹_› ‹_›).elim
    · cases h
  · intro fs gs ih m h; rw [joinC] at h
    obtain ⟨ms, h2, rfl⟩ := Option.map_eq_some_iff.mp h
    intro m B ha hb
    cases ha with | bundle ha hn => cases hb with | bundle hb _ =>
      refine .bundle (ih ms h2 m B ha hb) ?_
      rw [← SubFields.tags (lattice_bounds.2.2.2.2.2.1 fs gs ms h2).1]; exact hn
  · intro r cs q ds hc m h
    obtain ⟨rfl, hp⟩ := hc
    rw [joinC, if_pos ⟨rfl, hp⟩] at h; cases h
    intro _ _ ha _; exact ha
  · intro r cs q ds hc m h; rw [joinC, if_neg hc] at h; cases h
  · intro x y _ _ _ _ _ _ m h; rw [joinC] at h <;> try assumption
    cases h
  -- joinFields
  · intro ms h; rw [joinFields] at h; cases h; intros; exact .nil
  · intro a as u b bs m ms hms hm iha ihas ms' h m' B ha hb
    rw [joinFields] at h; simp only [↓reduceIte, hm, hms, Option.some.injEq] at h; subst h
    cases ha with | cons ha has => cases hb with | cons hb hbs =>
      exact .cons (iha m hm m' B ha hb) (ihas ms hms m' B has hbs)
  · intro a as u b bs hno _ _ ms' h
    rw [joinFields] at h; simp only [↓reduceIte] at h
    first
    | cases h
    | (split at h
       · exact (hno _ _ ‹_› ‹_›).elim
       · cases h)
  · intro t a as u b bs hne ms h; rw [joinFields] at h; simp only [hne, ↓reduceIte, reduceCtorEq] at h
  · intro x y _ _ ms h; rw [joinFields] at h <;> try assumption
    cases h
  -- meetCs
  · intro ms h; rw [meetCs] at h; cases h; intros; exact .nil
  · intro a as b bs ms hms ihas iha ms' h m B ha hb
    rw [meetCs] at h; simp only [hms, Option.some.injEq] at h; subst h
    cases ha with | cons ha has => cases hb with | cons hb hbs =>
      exact .cons (iha m B ha hb) (ihas ms hms m B has hbs)
  · intro a as b bs hms _ ms' h
    rw [meetCs] at h; simp only [hms, reduceCtorEq] at h
  · intro x y _ _ ms h; rw [meetCs] at h <;> try assumption
    cases h
  -- meetVs
  · intro ms h; rw [meetVs] at h; cases h; intros; exact .nil
  · intro a as b bs ms hms ihas iha ms' h m B ha hb
    rw [meetVs] at h; simp only [hms, Option.some.injEq] at h; subst h
    cases ha with | cons ha has => cases hb with | cons hb hbs =>
      exact .cons (iha m B ha hb) (ihas ms hms m B has hbs)
  · intro a as b bs hms _ ms' h
    rw [meetVs] at h; simp only [hms, reduceCtorEq] at h
  · intro x y _ _ ms h; rw [meetVs] at h <;> try assumption
    cases h

theorem joinC_wf (h : joinC a b = some j) (ha : CWF m B a) (hb : CWF m B b) : CWF m B j :=
  lattice_wf.2.2.2.2.1 a b j h m B ha hb

theorem joinC_ub (h : joinC a b = some j) : SubC a j ∧ SubC b j := lattice_bounds.2.2.2.2.1 a b j h

theorem thunkOf_wf : ∀ (a : VTy) {q : CTy}, a.thunkOf = some q → VWF m B a → CWF m B q
  | .bot_v, _, h, _ => by cases h; exact .bot_c
  | .thunk _, _, h, hw => by cases h; cases hw; assumption
  | .union a b, q, h, hw => by
    cases hw with
    | union wa wb =>
      simp only [VTy.thunkOf] at h
      rcases h1 : a.thunkOf with _ | q1 <;> rcases h2 : b.thunkOf with _ | q2 <;> simp only [h1, h2] at h
      all_goals first | (cases h; done) | exact joinC_wf h (thunkOf_wf a h1 wa) (thunkOf_wf b h2 wb)
  | .tag _, _, h, _ | .tuple _, _, h, _ | .var _, _, h, _ | .cap _, _, h, _ | .mu _ _, _, h, _ => by
    simp [VTy.thunkOf] at h

/-! Labelling aborts adds only the boundary to a term's labels. -/

mutual
theorem Val.labels_labelAbort : ∀ (x : Val) (l y : Nat), y ∈ (x.labelAbort l).labels → y = l ∨ y ∈ x.labels
  | .var _, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢
    grind
  | .tag _, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢
    grind
  | .tuple vs, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Vals.labels_labelAbort vs l y
    grind
  | .thunk b, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Comp.labels_labelAbort b l y
    grind
  | .roll _ _ w, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Val.labels_labelAbort w l y
    grind
  | .unroll w, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Val.labels_labelAbort w l y
    grind
  | .cap _ _ _, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢
    grind
theorem Vals.labels_labelAbort : ∀ (x : List Val) (l y : Nat), y ∈ Vals.labels (Vals.labelAbort l x) → y = l ∨ y ∈ Vals.labels x
  | [], l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢
    grind
  | w :: ws, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Val.labels_labelAbort w l y; have := Vals.labels_labelAbort ws l y
    grind
theorem Comp.labels_labelAbort : ∀ (x : Comp) (l y : Nat), y ∈ (x.labelAbort l).labels → y = l ∨ y ∈ x.labels
  | .var _, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢
    grind
  | .ret w, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Val.labels_labelAbort w l y
    grind
  | .letE c b, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Comp.labels_labelAbort c l y; have := Comp.labels_labelAbort b l y
    grind
  | .force w, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Val.labels_labelAbort w l y
    grind
  | .fn _ _ _ b, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Comp.labels_labelAbort b l y
    grind
  | .app f ws ds, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Comp.labels_labelAbort f l y; have := Vals.labels_labelAbort ws l y; have := Comps.labels_labelAbort ds l y
    grind
  | .global _ gs, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Vals.labels_labelAbort gs l y
    grind
  | .bundle fs, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Fields.labels_labelAbort fs l y
    grind
  | .bundleApp b _, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Comp.labels_labelAbort b l y
    grind
  | .matchE w bs, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Val.labels_labelAbort w l y; have := Cases.labels_labelAbort bs l y
    grind
  | .dup w b, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Val.labels_labelAbort w l y; have := Comp.labels_labelAbort b l y
    grind
  | .drop w, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Val.labels_labelAbort w l y
    grind
  | .handler _ _, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢
    grind
  | .withE bs b, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Bindings.labels_labelAbort bs l y; have := Comp.labels_labelAbort b l y
    grind
  | .perform w _ ws, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Val.labels_labelAbort w l y; have := Vals.labels_labelAbort ws l y
    grind
  | .abort w, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Val.labels_labelAbort w l y
    grind
  | .abortAt _ w, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Val.labels_labelAbort w l y
    grind
  | .frame _ _ cs b, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Clauses.labels_labelAbort cs l y; have := Comp.labels_labelAbort b l y
    grind
theorem Comps.labels_labelAbort : ∀ (x : List Comp) (l y : Nat), y ∈ Comps.labels (Comps.labelAbort l x) → y = l ∨ y ∈ Comps.labels x
  | [], l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢
    grind
  | c :: cs, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Comp.labels_labelAbort c l y; have := Comps.labels_labelAbort cs l y
    grind
theorem Fields.labels_labelAbort : ∀ (x : List (String × Comp)) (l y : Nat), y ∈ Fields.labels (Fields.labelAbort l x) → y = l ∨ y ∈ Fields.labels x
  | [], l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢
    grind
  | (_, c) :: fs, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Comp.labels_labelAbort c l y; have := Fields.labels_labelAbort fs l y
    grind
theorem Cases.labels_labelAbort : ∀ (x : List (Pat × Comp)) (l y : Nat), y ∈ Cases.labels (Cases.labelAbort l x) → y = l ∨ y ∈ Cases.labels x
  | [], l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢
    grind
  | (_, c) :: bs, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Comp.labels_labelAbort c l y; have := Cases.labels_labelAbort bs l y
    grind
theorem Clauses.labels_labelAbort : ∀ (x : List Clause) (l y : Nat), y ∈ Clauses.labels (Clauses.labelAbort l x) → y = l ∨ y ∈ Clauses.labels x
  | [], l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢
    grind
  | .mk _ _ _ b :: cs, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Comp.labels_labelAbort b l y; have := Clauses.labels_labelAbort cs l y
    grind
theorem Bindings.labels_labelAbort : ∀ (x : List Binding) (l y : Nat), y ∈ Bindings.labels (Bindings.labelAbort l x) → y = l ∨ y ∈ Bindings.labels x
  | [], l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢
    grind
  | .mk _ h :: bs, l, y, hy => by
    simp only [Val.labelAbort, Vals.labelAbort, Comp.labelAbort, Comps.labelAbort, Fields.labelAbort, Cases.labelAbort, Clauses.labelAbort, Bindings.labelAbort, Val.labels, Vals.labels, Comp.labels, Comps.labels, Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, List.mem_append, List.mem_cons] at hy ⊢; have := Comp.labels_labelAbort h l y; have := Bindings.labels_labelAbort bs l y
    grind
end

/-! The head rule of a value typing, before subsumption. -/

def ValHead (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : ValueContext) (Δ : ComputationContext) :
    Val → VTy → Scope → Prop
  | .var i, t, m => (Γ[i]? = some (t, m) ∧ m <:+ s ∧ VWF m [] t) ∨
      (m = [] ∧ (Γ[i]?.map Prod.fst = some t) ∧ t.plain = true ∧ VWF [] [] t)
  | .tag n, t, m => t = .tag n ∧ m = []
  | .cap l a c, t, m => t = .cap (.local l a c) ∧ Resource.capability (.local l a c) ∈ m ∧ m <:+ s
  | .tuple vs, t, m => ∃ ts, t = .tuple ts ∧ ValsTy sig s A Γ Δ vs ts m
  | .thunk c, t, m => ∃ r m', t = .thunk r ∧ m <:+ s ∧ CWF m [] r ∧
      CompTy sig m (AbortEnv.restrict A m) Γ Δ (Scope.capabilities m) c r m'
  | .roll x u v, t, m => t = .mu x u ∧ VWF m [] (.mu x u) ∧ ValTy sig s A Γ Δ v (u.subst x (.mu x u)) m
  | .unroll v, t, m => ∃ x u, t = u.subst x (.mu x u) ∧ ValTy sig s A Γ Δ v (.mu x u) m ∧
      VWF m [] (.mu x u) ∧ VWF m [] t

theorem vexpose (h : ValTy sig s A Γ Δ v T M) : ∃ t m, ValHead sig s A Γ Δ v t m ∧ SubV t T ∧ m <:+ M := by
  val_rec (fun s A Γ Δ v T M _ => ∃ t m, ValHead sig s A Γ Δ v t m ∧ SubV t T ∧ m <:+ M)
    (fun _ _ _ _ _ _ _ _ _ => True) h
  all_goals try (intros; exact True.intro)
  case vvar => intros; exact ⟨_, _, .inl ⟨by assumption, by assumption, by assumption⟩, .refl, List.suffix_refl _⟩
  case vplain =>
    intros; rename_i hi hp hw
    exact ⟨_, _, .inr ⟨rfl, by simp [hi], hp, hw⟩, .refl, List.suffix_refl _⟩
  case vtag => intros; exact ⟨_, _, ⟨rfl, rfl⟩, .refl, List.suffix_refl _⟩
  case vcap => intros; exact ⟨_, _, ⟨rfl, by assumption, by assumption⟩, .refl, List.suffix_refl _⟩
  case vtuple => intros; exact ⟨_, _, ⟨_, rfl, by assumption⟩, .refl, List.suffix_refl _⟩
  case vthunk =>
    intros; rename_i hm hw hb _
    exact ⟨_, _, ⟨_, _, rfl, hm, hw, hb⟩, .refl, List.suffix_refl _⟩
  case vroll => intros; exact ⟨_, _, ⟨rfl, by assumption, by assumption⟩, .refl, List.suffix_refl _⟩
  case vunroll =>
    intros; rename_i hv hw hw' _
    exact ⟨_, _, ⟨_, _, rfl, hv, hw, hw'⟩, .refl, List.suffix_refl _⟩
  case vsub =>
    intros; rename_i hs _ hmm _ ih
    obtain ⟨t, m, hh, h1, h2⟩ := ih
    exact ⟨t, m, hh, .trans h1 hs, h2.trans hmm⟩

/-! Widening composes. -/

theorem CTy.global_of_sub (h : SubC a q) (hq : q.global = true) : a.global = true := by
  cases q with
  | ret t =>
    rcases SubC.plain_of h hq with rfl | ⟨t0, rfl, hp⟩
    · rfl
    · exact hp
  | bot_c => rw [SubC.bot_inv h]; rfl
  | _ => simp [CTy.global] at hq

theorem Widen.toGlobal (h : Widen s a la q mq) (hq : q.global = true) : Widen s a la q [] := by
  cases q with
  | ret t => exact h.plain hq
  | bot_c => exact h.bot
  | _ => simp [CTy.global] at hq

theorem Widen.trans (h1 : Widen s a la q mq) (h2 : Widen s q mq r m) : Widen s a la r m := by
  rcases h2 with ⟨rfl, rfl | ⟨hq, rfl⟩⟩ | ⟨hs, hw, hr, hm⟩
  · exact h1
  · exact h1.toGlobal hq
  · refine .inr ⟨.trans h1.sub hs, hw, ?_, hm⟩
    rcases h1.reach with h | h
    · rcases hr with hr | hr
      · exact .inl (h.trans hr)
      · exact .inr (CTy.global_of_sub h1.sub hr)
    · exact .inr h

/-! `labelOpt` by constructor. -/

@[simp] theorem Val.labelOpt_var : Val.labelOpt ab (.var i : Val) = .var i := by cases ab <;> rfl
@[simp] theorem Val.labelOpt_tag : Val.labelOpt ab (.tag n : Val) = .tag n := by cases ab <;> rfl
@[simp] theorem Val.labelOpt_tuple : Val.labelOpt ab (.tuple vs : Val) = .tuple (Vals.labelOpt ab vs) := by cases ab <;> rfl
@[simp] theorem Val.labelOpt_thunk : Val.labelOpt ab (.thunk b : Val) = .thunk (Comp.labelOpt ab b) := by cases ab <;> rfl
@[simp] theorem Val.labelOpt_roll : Val.labelOpt ab (.roll x t w : Val) = .roll x t (Val.labelOpt ab w) := by cases ab <;> rfl
@[simp] theorem Val.labelOpt_unroll : Val.labelOpt ab (.unroll w : Val) = .unroll (Val.labelOpt ab w) := by cases ab <;> rfl
@[simp] theorem Val.labelOpt_cap : Val.labelOpt ab (.cap k a c : Val) = .cap k a c := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_var : Comp.labelOpt ab (.var i : Comp) = .var i := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_ret : Comp.labelOpt ab (.ret v : Comp) = .ret (Val.labelOpt ab v) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_letE : Comp.labelOpt ab (.letE c b : Comp) = .letE (Comp.labelOpt ab c) (Comp.labelOpt ab b) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_force : Comp.labelOpt ab (.force v : Comp) = .force (Val.labelOpt ab v) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_fn : Comp.labelOpt ab (.fn fs vs cs b : Comp) = .fn fs vs cs (Comp.labelOpt ab b) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_app : Comp.labelOpt ab (.app f vs cs : Comp) = .app (Comp.labelOpt ab f) (Vals.labelOpt ab vs) (Comps.labelOpt ab cs) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_global : Comp.labelOpt ab (.global n gs : Comp) = .global n (Vals.labelOpt ab gs) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_bundle : Comp.labelOpt ab (.bundle fs : Comp) = .bundle (Fields.labelOpt ab fs) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_bundleApp : Comp.labelOpt ab (.bundleApp c t : Comp) = .bundleApp (Comp.labelOpt ab c) t := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_matchE : Comp.labelOpt ab (.matchE v bs : Comp) = .matchE (Val.labelOpt ab v) (Cases.labelOpt ab bs) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_dup : Comp.labelOpt ab (.dup v b : Comp) = .dup (Val.labelOpt ab v) (Comp.labelOpt ab b) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_drop : Comp.labelOpt ab (.drop v : Comp) = .drop (Val.labelOpt ab v) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_handler : Comp.labelOpt ab (.handler r cs : Comp) = .handler r cs := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_withE : Comp.labelOpt ab (.withE bs b : Comp) = .withE (Bindings.labelOpt ab bs) (Comp.labelOpt ab b) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_perform : Comp.labelOpt ab (.perform v op vs : Comp) = .perform (Val.labelOpt ab v) op (Vals.labelOpt ab vs) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_abortAt : Comp.labelOpt ab (.abortAt k w : Comp) = .abortAt k (Val.labelOpt ab w) := by cases ab <;> rfl
@[simp] theorem Comp.labelOpt_abort_none : Comp.labelOpt none (.abort w) = .abort w := rfl
@[simp] theorem Comp.labelOpt_abort_some : Comp.labelOpt (some l) (.abort w) = .abortAt l (Val.labelOpt (some l) w) := rfl
@[simp] theorem Vals.labelOpt_nil : Vals.labelOpt ab [] = [] := by cases ab <;> rfl
@[simp] theorem Vals.labelOpt_cons : Vals.labelOpt ab (v :: vs) = Val.labelOpt ab v :: Vals.labelOpt ab vs := by cases ab <;> rfl
@[simp] theorem Comps.labelOpt_nil : Comps.labelOpt ab [] = [] := by cases ab <;> rfl
@[simp] theorem Comps.labelOpt_cons : Comps.labelOpt ab (c :: cs) = Comp.labelOpt ab c :: Comps.labelOpt ab cs := by cases ab <;> rfl
@[simp] theorem Fields.labelOpt_nil : Fields.labelOpt ab [] = [] := by cases ab <;> rfl
@[simp] theorem Fields.labelOpt_cons : Fields.labelOpt ab ((t, c) :: fs) = (t, Comp.labelOpt ab c) :: Fields.labelOpt ab fs := by cases ab <;> rfl
@[simp] theorem Cases.labelOpt_nil : Cases.labelOpt ab [] = [] := by cases ab <;> rfl
@[simp] theorem Cases.labelOpt_cons : Cases.labelOpt ab ((p, c) :: bs) = (p, Comp.labelOpt ab c) :: Cases.labelOpt ab bs := by cases ab <;> rfl
@[simp] theorem Bindings.labelOpt_nil : Bindings.labelOpt ab [] = [] := by cases ab <;> rfl
@[simp] theorem Bindings.labelOpt_cons : Bindings.labelOpt ab (.mk ns h :: bs) = .mk ns (Comp.labelOpt ab h) :: Bindings.labelOpt ab bs := by cases ab <;> rfl
@[simp] theorem Bindings.names_labelOpt : Bindings.names (Bindings.labelOpt ab bs) = Bindings.names bs := by
  cases ab
  · rfl
  · exact Bindings.names_labelAbort _ _
theorem Comp.labels_labelOpt (h : y ∈ (Comp.labelOpt ab c).labels) : (∃ l, ab = some l ∧ y = l) ∨ y ∈ c.labels := by
  cases ab with
  | none => exact .inr h
  | some l => rcases Comp.labels_labelAbort c l y h with h | h
              · exact .inl ⟨l, rfl, h⟩
              · exact .inr h
theorem Comp.frameFree_labelOpt : FrameFree (Comp.labelOpt ab c) ↔ FrameFree c := by
  cases ab
  · rfl
  · exact Comp.frameFree_labelAbort _ _

/-! The labels inference must avoid: every scope label of the context is in `L`. -/

def Covers (L : List Nat) (s : Scope) (A : AbortEnv) (Γ : ValueContext) (Δ : ComputationContext) : Prop :=
  (∀ x ∈ Scope.labels s, x ∈ L) ∧ (∀ x ∈ AbortEnv.labels A, x ∈ L) ∧
  (∀ e ∈ Γ, ∀ x ∈ Scope.labels e.2, x ∈ L) ∧ (∀ e ∈ Δ, ∀ x ∈ Scope.labels e.1, x ∈ L)

def EffCovers (L : List Nat) (es : EffectSet) : Prop := ∀ x ∈ es.flatMap Effects.CapRef.labels, x ∈ L

theorem Covers.fresh (h : Covers L s A Γ Δ) (he : EffCovers L es) (hl : l ∉ L) (ht : l ∉ ctxTypeLabels Γ Δ) :
    l ∉ checkLabels s A Γ Δ es := by
  intro hc
  simp only [checkLabels, List.mem_append] at hc
  rcases hc with (((hc | hc) | hc) | hc) | hc
  · exact hl (h.1 _ hc)
  · exact hl (h.2.1 _ hc)
  · obtain ⟨⟨t, m⟩, he, hx⟩ := List.mem_flatMap.mp hc
    rcases List.mem_append.mp hx with hx | hx
    · exact ht (List.mem_append_left _ (List.mem_flatMap.mpr ⟨t, List.mem_map.mpr ⟨_, he, rfl⟩, hx⟩))
    · exact hl (h.2.2.1 _ he _ hx)
  · obtain ⟨⟨sc, r⟩, he, hx⟩ := List.mem_flatMap.mp hc
    rcases List.mem_append.mp hx with hx | hx
    · exact hl (h.2.2.2 _ he _ hx)
    · exact ht (List.mem_append_right _ (List.mem_flatMap.mpr ⟨r, List.mem_map.mpr ⟨_, he, rfl⟩, hx⟩))
  · exact hl (he _ hc)

theorem Covers.bind (h : Covers L s A Γ Δ) (hm : m <:+ s) (ts : List VTy) :
    Covers L s A (ts.map (·, m) ++ Γ) Δ := by
  refine ⟨h.1, h.2.1, fun e he x hx => ?_, h.2.2.2⟩
  rcases List.mem_append.mp he with he | he
  · obtain ⟨t, -, rfl⟩ := List.mem_map.mp he
    exact h.1 _ (labels_of_suffix hm hx)
  · exact h.2.2.1 _ he _ hx

theorem Covers.cons (h : Covers L s A Γ Δ) (hm : m <:+ s) (t : VTy) : Covers L s A ((t, m) :: Γ) Δ :=
  h.bind hm [t]

theorem Covers.mono (h : Covers L s A Γ Δ) (hL : ∀ x ∈ L, x ∈ L') : Covers L' s A Γ Δ :=
  ⟨fun x hx => hL _ (h.1 x hx), fun x hx => hL _ (h.2.1 x hx), fun e he x hx => hL _ (h.2.2.1 e he x hx),
    fun e he x hx => hL _ (h.2.2.2 e he x hx)⟩

theorem AbortEnv.labels_sub {L : List Nat} {A A' : AbortEnv} (hA : ∀ e ∈ A', ∃ e0 ∈ A, AbortEnv.labels [e] = AbortEnv.labels [e0])
    (h : ∀ x ∈ AbortEnv.labels A, x ∈ L) : ∀ x ∈ AbortEnv.labels A', x ∈ L := by
  intro x hx
  obtain ⟨e, he, hx⟩ := List.mem_flatMap.mp hx
  obtain ⟨e0, he0, heq⟩ := hA e he
  have : x ∈ AbortEnv.labels [e] := by simp [AbortEnv.labels]; simpa using hx
  rw [heq] at this
  simp [AbortEnv.labels] at this
  exact h x (List.mem_flatMap.mpr ⟨e0, he0, by simpa using this⟩)

theorem Covers.restrict (h : Covers L s A Γ Δ) (hm : m <:+ s) : Covers L m (restrictb A m) Γ Δ := by
  refine ⟨fun x hx => h.1 _ (labels_of_suffix hm hx), AbortEnv.labels_sub (fun e he => ⟨e, ?_, rfl⟩) h.2.1,
    h.2.2.1, h.2.2.2⟩
  exact (List.mem_filter.mp he).1

theorem Resource.labels_shift (r : Resource) : Resource.labels (Resource.shift r) = Resource.labels r := by
  cases r <;> rfl

theorem Scope.labels_shift' (m : Scope) : Scope.labels (Scope.shift m) = Scope.labels m := by
  simp [Scope.labels, Scope.shift, List.flatMap_map, Resource.labels_shift]

theorem Covers.enter (h : Covers L s A Γ Δ) (hm : m <:+ s) (vs : List VTy) (cs : List CTy) :
    Covers L (.call 0 :: Scope.shift m) (shiftAbortEnv (restrictb A m)) (enterValues m vs Γ)
      (enterContext m cs Δ) := by
  have hlm : ∀ x ∈ Scope.labels (Resource.call 0 :: Scope.shift m), x ∈ L := by
    intro x hx
    simp only [Scope.labels, List.flatMap_cons, Resource.labels, List.nil_append] at hx
    exact h.1 _ (labels_of_suffix hm (by rw [← Scope.labels_shift' m]; exact hx))
  refine ⟨hlm, AbortEnv.labels_sub (fun e he => ?_) h.2.1, fun e he x hx => ?_, fun e he x hx => ?_⟩
  · obtain ⟨e0, he0, rfl⟩ := List.mem_map.mp he
    refine ⟨e0, (List.mem_filter.mp he0).1, ?_⟩
    simp [AbortEnv.labels, Scope.labels_shift']
  · unfold enterValues at he
    rcases List.mem_append.mp he with he | he
    · obtain ⟨t, -, rfl⟩ := List.mem_map.mp he; exact hlm x hx
    · obtain ⟨⟨t, k⟩, he', rfl⟩ := List.mem_map.mp he
      exact h.2.2.1 _ he' x (by simpa [Scope.labels_shift'] using hx)
  · unfold enterContext at he
    rcases List.mem_append.mp he with he | he
    · obtain ⟨t, -, rfl⟩ := List.mem_map.mp he; exact hlm x hx
    · obtain ⟨⟨k, t⟩, he', rfl⟩ := List.mem_map.mp he
      exact h.2.2.2 _ he' x (by simpa [Scope.labels_shift'] using hx)

theorem Scope.labels_capScope (h : x ∈ Scope.labels (capScope l ns)) : x = l := by
  simp only [Scope.labels, capScope, capRefs, Effects.capRefs, List.map_map, List.mem_flatMap,
    List.mem_map] at h
  obtain ⟨_, ⟨⟨a, c⟩, -, rfl⟩, hx⟩ := h
  simpa [Function.comp, Resource.labels, Effects.CapRef.labels] using hx

theorem Covers.withE (h : Covers L s A Γ Δ) (l : Nat) (ns : List (String × String)) :
    Covers (l :: L) (capScope l ns ++ s) A
      ((capTypes l ns).map (·, capScope l ns ++ s) ++ Γ) Δ := by
  have hs : ∀ x ∈ Scope.labels (capScope l ns ++ s), x ∈ l :: L := by
    intro x hx
    rw [Scope.labels_append, List.mem_append] at hx
    rcases hx with hx | hx
    · rw [Scope.labels_capScope hx]; exact List.mem_cons_self
    · exact .tail _ (h.1 _ hx)
  refine ⟨hs, fun x hx => .tail _ (h.2.1 x hx), fun e he x hx => ?_, fun e he x hx => .tail _ (h.2.2.2 e he x hx)⟩
  rcases List.mem_append.mp he with he | he
  · obtain ⟨t, -, rfl⟩ := List.mem_map.mp he; exact hs x hx
  · exact .tail _ (h.2.2.1 e he x hx)

theorem EffCovers.withE (h : EffCovers L es) (l : Nat) (ns : List (String × String)) :
    EffCovers (l :: L) (capRefs l ns ++ es) := by
  intro x hx
  rw [List.flatMap_append, List.mem_append] at hx
  rcases hx with hx | hx
  · simp only [capRefs, Effects.capRefs, List.mem_flatMap, List.mem_map] at hx
    obtain ⟨_, ⟨⟨a, c⟩, -, rfl⟩, hx⟩ := hx
    simp [Effects.CapRef.labels] at hx; subst hx; exact List.mem_cons_self
  · exact .tail _ (h x hx)

theorem Covers.clause (h : Covers L s A Γ Δ) (hr : ∀ x ∈ r.labels, x ∈ L) (l : Nat) (ps : List VTy) :
    Covers (l :: L) (.abort l :: s) ((l, (r, s)) :: A) (ps.map (·, .abort l :: s) ++ Γ) Δ := by
  have hs : ∀ x ∈ Scope.labels (.abort l :: s), x ∈ l :: L := by
    intro x hx
    simp only [Scope.labels, List.flatMap_cons, Resource.labels, List.cons_append, List.nil_append,
      List.mem_cons] at hx
    rcases hx with rfl | hx
    · exact List.mem_cons_self
    · exact .tail _ (h.1 _ hx)
  refine ⟨hs, fun x hx => ?_, fun e he x hx => ?_, fun e he x hx => .tail _ (h.2.2.2 e he x hx)⟩
  · simp only [AbortEnv.labels, List.flatMap_cons, List.cons_append, List.mem_cons, List.mem_append] at hx
    rcases hx with rfl | (hx | hx) | hx
    · exact List.mem_cons_self
    · exact .tail _ (hr x hx)
    · exact .tail _ (h.1 x hx)
    · exact .tail _ (h.2.1 x hx)
  · rcases List.mem_append.mp he with he | he
    · obtain ⟨t, -, rfl⟩ := List.mem_map.mp he; exact hs x hx
    · exact .tail _ (h.2.2.1 e he x hx)

theorem EffCovers.mono (h : EffCovers L es) (hL : ∀ x ∈ L, x ∈ L') : EffCovers L' es := fun x hx => hL _ (h x hx)

theorem EffCovers.capabilities (h : Covers L s A Γ Δ) : EffCovers L (Scope.capabilities s) := by
  intro x hx
  obtain ⟨c, hc, hx⟩ := List.mem_flatMap.mp hx
  simp only [Scope.capabilities, List.mem_filterMap] at hc
  obtain ⟨r, hr, he⟩ := hc
  cases r <;> simp at he
  subst he
  exact h.1 x (List.mem_flatMap.mpr ⟨_, hr, hx⟩)

/-! Small facts the completeness proof uses. -/

theorem List.nodup_eraseDups' {α : Type} [BEq α] [LawfulBEq α] : ∀ (l : List α), l.eraseDups.Nodup
  | [] => .nil
  | a :: as => by
    rw [List.eraseDups_cons]
    refine List.nodup_cons.mpr ⟨?_, List.nodup_eraseDups' _⟩
    simp [List.mem_eraseDups]
termination_by l => l.length
decreasing_by exact Nat.lt_succ_of_le (List.length_filter_le _ _)

theorem List.inj_of_nodup_map {α β : Type} {key : α → β} : ∀ {l : List α}, (l.map key).Nodup →
    ∀ {x y : α}, x ∈ l → y ∈ l → key x = key y → x = y
  | [], _, _, _, hx, _, _ => by cases hx
  | a :: l, hn, x, y, hx, hy, hk => by
    simp only [List.map_cons, List.nodup_cons, List.mem_map] at hn
    rcases List.mem_cons.mp hx with rfl | hx' <;> rcases List.mem_cons.mp hy with rfl | hy'
    · rfl
    · exact (hn.1 ⟨y, hy', hk.symm⟩).elim
    · exact (hn.1 ⟨x, hx', hk⟩).elim
    · exact List.inj_of_nodup_map hn.2 hx' hy' hk

theorem find?_key {α β : Type} [DecidableEq β] {key : α → β} {l : List α} {x : α} (hn : (l.map key).Nodup) (hx : x ∈ l) :
    l.find? (fun y => decide (key y = key x)) = some x := by
  obtain ⟨y, hy⟩ := Option.isSome_iff_exists.mp (List.find?_isSome (p := fun y => decide (key y = key x)).mpr ⟨x, hx, decide_eq_true rfl⟩)
  have hk : key y = key x := of_decide_eq_true (List.find?_some (p := fun y => decide (key y = key x)) hy)
  have hm := List.mem_of_find?_eq_some hy
  rw [hy, List.inj_of_nodup_map hn hm hx hk]

theorem findOp_of (hsig : sig.WellFormed) (h : OperationAt sig cap op o) : findOp sig cap op = some o := by
  obtain ⟨d, hd, rfl, ho, rfl⟩ := h
  have h1 : sig.capabilities.find? (·.name = d.name) = some d := find?_key (key := Capability.name) hsig.1 hd
  have h2 : d.operations.find? (·.name = o.name) = some o :=
    find?_key (key := Operation.name) (hsig.2.2 d hd).1 ho
  simp [findOp, h1, h2]

theorem CWF.global (h : CWF m B r) (hr : r.global = true) : CWF [] B r := by
  cases r <;> simp [CTy.global] at hr
  · cases h with | ret h => exact .ret (VWF.plain h hr)
  · exact .bot_c

theorem CWF.unshift (h : CWF (Scope.shift m) B r) : CWF m B r :=
  CWF.caps (fun _ h => (Scope.mem_shift_noncall (by intro k hk; cases hk)).mp h) h

theorem mem_capabilities (h : c ∈ Scope.capabilities s) : Resource.capability c ∈ s := by
  simp only [Scope.capabilities, List.mem_filterMap] at h
  obtain ⟨r, hr, he⟩ := h
  cases r <;> simp at he
  subst he; exact hr

theorem CWF.effCovers (h : Covers L s A Γ Δ) (hw : CWF s B r) : EffCovers L r.effects := by
  intro x hx
  cases r <;> simp only [CTy.effects, List.flatMap_nil, List.not_mem_nil] at hx
  obtain ⟨c, hc, hx'⟩ := List.mem_flatMap.mp hx
  cases hw with
  | fn he _ _ _ => exact h.1 x (List.mem_flatMap.mpr ⟨_, he c hc, hx'⟩)

/-- The type of a computation, read at a locality where it is formed or globally. -/
theorem CWF.widen (h : CWF la B q) (hr : la <:+ m ∨ q.global = true) : CWF m B q := by
  rcases hr with hr | hr
  · exact CWF.suffix hr h
  · exact CWF.suffix List.nil_suffix (h.global hr)

theorem joinAll_ub : ∀ {rs : List CTy} {j : CTy}, joinAll rs = some j → ∀ x ∈ rs, SubC x j
  | [], _, _, x, hx => by cases hx
  | r :: rs, j, h, x, hx => by
    simp only [joinAll] at h
    obtain ⟨j0, h0, h1⟩ := Option.bind_eq_some_iff.mp h
    have hb := joinC_ub h1
    rcases List.mem_cons.mp hx with rfl | hx
    · exact hb.1
    · exact .trans (joinAll_ub h0 x hx) hb.2

theorem joinAll_lub : ∀ {rs : List CTy} {u : CTy}, (∀ x ∈ rs, SubC x u) → ∃ j, joinAll rs = some j ∧ SubC j u
  | [], _, _ => ⟨.bot_c, rfl, .bot_c⟩
  | r :: rs, u, h => by
    obtain ⟨j0, h0, s0⟩ := joinAll_lub (rs := rs) (fun x hx => h x (.tail _ hx))
    obtain ⟨j, hj, sj⟩ := joinC_lub (h r List.mem_cons_self) s0
    exact ⟨j, by simp [joinAll, h0, hj], sj⟩

theorem joinAll_wf : ∀ {rs : List CTy} {j : CTy}, joinAll rs = some j → (∀ x ∈ rs, CWF m B x) → CWF m B j
  | [], _, h, _ => by cases h; exact .bot_c
  | r :: rs, j, h, hw => by
    simp only [joinAll] at h
    obtain ⟨j0, h0, h1⟩ := Option.bind_eq_some_iff.mp h
    exact joinC_wf h1 (hw r List.mem_cons_self) (joinAll_wf h0 fun x hx => hw x (.tail _ hx))

theorem SubFields.lookup : ∀ {ts' ts : List (String × CTy)}, SubFields ts' ts → (ts.map Prod.fst).Nodup →
    (tag, r) ∈ ts → ∃ r', ts'.lookup tag = some r' ∧ SubC r' r
  | [], [], .nil, _, h => by cases h
  | (u, a) :: ts', (_, b) :: ts, .cons hab hs, hn, h => by
    simp only [List.map_cons, List.nodup_cons, List.mem_map] at hn
    rcases List.mem_cons.mp h with h | h
    · cases h; exact ⟨a, by simp [List.lookup], hab⟩
    · have hne : tag ≠ u := fun he => hn.1 ⟨_, h, by simp [he]⟩
      obtain ⟨r', h1, h2⟩ := SubFields.lookup hs hn.2 h
      have hb : (tag == u) = false := by simp [hne]
      exact ⟨r', by simp [List.lookup, hb, h1], h2⟩

theorem List.mem_of_lookup {β : Type} : ∀ {l : List (String × β)} {k : String} {v : β}, l.lookup k = some v → (k, v) ∈ l
  | [], _, _, h => by cases h
  | (a, b) :: l, k, v, h => by
    simp only [List.lookup] at h
    split at h
    · rename_i he; cases h; simp at he; subst he; exact List.mem_cons_self
    · exact .tail _ (List.mem_of_lookup h)

/-! Choosing a locality: the chosen one is at most the derivation's. -/

theorem exists_pick {α : Type} {ok : Scope → Bool} {mk : Scope → α} {P : α → Prop} (hM : M <:+ s)
    (hok : ok M = true) (h : ∀ m, m <:+ M → m <:+ s → ok m = true → P (mk m)) :
    ∃ x, pick s ok mk = some x ∧ P x := by
  obtain ⟨m, h1, h2, h3, h4⟩ := pick_complete (mk := mk) hM hok
  exact ⟨_, h1, h m h3 h4 h2⟩

theorem exists_findSome {β : Type} {f : Scope → Option β} {P : β → Prop} (hM : M <:+ s)
    (hs : (f M).isSome) (h : ∀ m, m <:+ M → m <:+ s → ∀ x, f m = some x → P x) :
    ∃ x, (Scope.tailsUp s).findSome? f = some x ∧ P x := by
  obtain ⟨m, h1, h2, h3, h4⟩ := tails_findSome hM hs
  obtain ⟨x, hx⟩ := Option.isSome_iff_exists.mp h2
  exact ⟨x, by rw [h1, hx], h m h3 h4 x hx⟩

theorem findSome?_some_of {α β : Type} {F : α → Option β} {r : β} :
    ∀ {l : List α}, (∀ a ∈ l, F a = none ∨ F a = some r) → (∃ a ∈ l, F a = some r) → l.findSome? F = some r
  | [], _, ⟨_, h, _⟩ => by cases h
  | a :: l, hF, ⟨b, hb, hbr⟩ => by
    rw [List.findSome?_cons]
    rcases hF a List.mem_cons_self with h | h
    · rw [h]
      rcases List.mem_cons.mp hb with rfl | hb
      · rw [h] at hbr; cases hbr
      · exact findSome?_some_of (fun x hx => hF x (.tail _ hx)) ⟨b, hb, hbr⟩
    · rw [h]

theorem findSome?_none_of {α β : Type} {F : α → Option β} :
    ∀ {l : List α}, (∀ a ∈ l, F a = none) → l.findSome? F = none
  | [], _ => rfl
  | a :: l, hF => by
    rw [List.findSome?_cons, hF a List.mem_cons_self]
    exact findSome?_none_of fun x hx => hF x (.tail _ hx)

theorem AVals.ty_eq_map : ∀ as : List AVal, AVals.ty as = as.map AVal.ty
  | [] => rfl
  | a :: as => by simp [AVals.ty, AVals.ty_eq_map as]

theorem VTy.subst_bot_v (x : String) (r : VTy) : VTy.bot_v.subst x r = .bot_v := by
  simp [VTy.subst]

theorem Narrow.head (hs : SubV t' t) (hm : m' <:+ m) (hw : VWF m' [] t') (Γ : ValueContext) :
    Narrow ((t, m) :: Γ) ((t', m') :: Γ) := by
  simpa using Narrow.bindings (ts' := [t']) (ts := [t]) (.cons hs .nil) (by simpa using hw) hm Γ

theorem capabilities_of_mem (h : Resource.capability c ∈ s) : c ∈ Scope.capabilities s := by
  simp only [Scope.capabilities, List.mem_filterMap]
  exact ⟨_, h, rfl⟩

theorem CWF.effects_caps (h : CWF s B r) : Included r.effects (Scope.capabilities s) := by
  intro c hc
  cases r <;> simp [CTy.effects] at hc
  cases h with | fn he _ _ _ => exact capabilities_of_mem (he c hc)

theorem Fields.labelOpt_tags : ∀ fs : List (String × Comp), (Fields.labelOpt ab fs).map Prod.fst = fs.map Prod.fst
  | [] => by simp
  | (t, c) :: fs => by simp [Fields.labelOpt_tags fs]

/-- The value a widened computation returns, and where. -/
theorem retOf_widen {a : AComp} (hw : Widen s a.ty a.loc (.ret t) m₁) (hreg : CWF a.loc [] a.ty) :
    ∃ t', a.ty.retOf = some t' ∧ SubV t' t ∧ VWF a.effLoc [] t' ∧
      Widen s a.ty a.loc (.ret t') a.effLoc ∧ a.effLoc <:+ m₁ ∧ a.effLoc <:+ a.loc := by
  have hsh := subC_shape hw.sub
  unfold AComp.effLoc
  cases hT : a.ty with
  | ret y =>
    rw [hT] at hsh hreg hw
    obtain ⟨_, he, hy⟩ := hsh
    cases he
    cases hreg with
    | ret hreg =>
      by_cases hp : y.plain = true
      · simp only [CTy.retOf, CTy.global, hp, ↓reduceIte, Option.some.injEq, exists_eq_left']
        exact ⟨hy, VWF.plain hreg hp, .inl ⟨rfl, .inr ⟨hp, rfl⟩⟩, List.nil_suffix, List.nil_suffix⟩
      · have hp' : y.plain = false := by simpa using hp
        simp only [CTy.retOf, CTy.global, hp', Bool.false_eq_true, ↓reduceIte, Option.some.injEq,
          exists_eq_left']
        exact ⟨hy, hreg, .inl ⟨rfl, .inl rfl⟩, hw.loc (by simp [CTy.global, hp']), List.suffix_refl _⟩
  | bot_c =>
    simp only [CTy.retOf, CTy.global, ↓reduceIte, Option.some.injEq, exists_eq_left']
    exact ⟨.bot_v, .bot_v, .inr ⟨.bot_c, .ret .bot_v, .inr rfl, List.nil_suffix⟩, List.nil_suffix,
      List.nil_suffix⟩
  | fn => rw [hT] at hsh; obtain ⟨_, _, _, _, he, _⟩ := hsh; cases he
  | bundle => rw [hT] at hsh; obtain ⟨_, he, _⟩ := hsh; cases he
  | handler => rw [hT] at hsh; obtain ⟨_, he, _⟩ := hsh; cases he

/-- A handler expression's capabilities, read off its clauses, are its `for` list up to order. -/
theorem handler_caps {caps : List String} {cs : List Clause} (hsig : sig.WellFormed) (hn : caps.Nodup)
    (h1 : ∀ cap ∈ caps, ∃ d ∈ sig.capabilities, d.name = cap)
    (h2 : ∀ cap op ts b, Clause.mk cap op ts b ∈ cs → cap ∈ caps ∧ ∃ o, OperationAt sig cap op o ∧ ts = o.params)
    (h3 : ∀ cap ∈ caps, ∀ op o, OperationAt sig cap op o → ∃ b, Clause.mk cap op o.params b ∈ cs) :
    ((cs.map Clause.cap).eraseDups).Perm caps := by
  refine (List.perm_ext_iff_of_nodup (List.nodup_eraseDups' _) hn).mpr fun x => ?_
  rw [List.mem_eraseDups, List.mem_map]
  constructor
  · rintro ⟨⟨cap, op, ts, b⟩, hm, rfl⟩
    exact (h2 _ _ _ _ hm).1
  · intro hx
    obtain ⟨d, hd, rfl⟩ := h1 x hx
    obtain ⟨o, ho⟩ := List.exists_mem_of_ne_nil _ (hsig.2.2 d hd).2.2
    obtain ⟨b, hb⟩ := h3 _ hx o.name o ⟨d, hd, rfl, ho, rfl⟩
    exact ⟨_, hb, rfl⟩

section
variable {sig : Signature} (hsig : sig.WellFormed) (hst : SigFormed sig)
include hsig hst

theorem okV_reg (h : okV sig s A Γ Δ a = true) : VWF a.loc [] a.ty ∧ a.loc <:+ s :=
  have hv := okV_sound hsig hst a h
  ⟨hv.regular, hv.locality⟩

theorem okC_reg (h : okC sig s A Γ Δ es a = true) : CWF a.loc [] a.ty ∧ a.loc <:+ s :=
  have hc := okC_sound hsig hst a h
  ⟨CompTy.regular hsig hc, hc.locality⟩

end

/-! Capability arguments of a top-level call. -/

theorem capsOf_complete : ∀ (acs : List AVal) (ts : List VTy), SubVs (AVals.ty acs) ts →
    (∀ t ∈ ts, t = .bot_v ∨ ∃ c, t = .cap c) →
    ∃ ks, (acs.map fun a : AVal => a.ty.capOf).mapM id = some ks ∧ ks.length = ts.length ∧
      (.bot_v ∈ ts → ks.all Option.isSome = false) ∧
      (∀ refs, ts = refs.map VTy.cap → ks.all Option.isSome = true → ks.filterMap id = refs)
  | [], [], _, _ => by
    refine ⟨[], rfl, rfl, fun h => (by cases h), fun refs h _ => ?_⟩
    cases refs
    · rfl
    · cases h
  | a :: acs, t :: ts, hs, ht => by
    simp only [AVals.ty] at hs
    cases hs with
    | cons h1 h2 =>
      obtain ⟨ks, hk, hl, hb, hr⟩ := capsOf_complete acs ts h2 fun x hx => ht x (.tail _ hx)
      have hk1 : ∃ k, a.ty.capOf = some k ∧ (t = .bot_v → k = none) ∧ (∀ c, t = .cap c → k = some c ∨ k = none) := by
        rcases ht t List.mem_cons_self with rfl | ⟨c, rfl⟩
        · refine ⟨none, capOf_bot _ (subV_complete h1), fun _ => rfl, fun _ h => ?_⟩
          cases h
        · rcases capOf_sub _ (subV_complete h1) with h | ⟨h, _⟩
          · refine ⟨_, h, fun h => ?_, fun c' h' => ?_⟩
            · cases h
            · cases h'; exact Or.inl rfl
          · refine ⟨_, h, fun h => ?_, fun _ _ => Or.inr rfl⟩
            cases h
      obtain ⟨k, hk1, hkb, hkc⟩ := hk1
      refine ⟨k :: ks, by simp [List.mapM_cons, hk1, hk], by simp [hl], fun hm => ?_, fun refs hrefs ha => ?_⟩
      · rcases List.mem_cons.mp hm with hm | hm
        · simp [hkb hm.symm]
        · simp [hb hm]
      · cases refs with
        | nil => cases hrefs
        | cons c refs =>
          simp only [List.map_cons, List.cons.injEq] at hrefs
          obtain ⟨rfl, rfl⟩ := hrefs
          simp only [List.all_cons, Bool.and_eq_true] at ha
          rcases hkc c rfl with rfl | rfl
          · simp [hr refs rfl ha.2]
          · simp at ha
  | [], _ :: _, hs, _ | _ :: _, [], hs, _ => by simp only [AVals.ty] at hs; cases hs

theorem globalBot_checkVs (hsig : sig.WellFormed) (hst : SigFormed sig) :
    ∀ (acs : List AVal) (ks : List (Option CapRef)), (acs.map fun a : AVal => a.ty.capOf).mapM id = some ks →
      okVs sig s A Γ Δ s acs = true → checkVs sig s A Γ Δ acs (ks.map VTy.ofCap) s = true
  | [], ks, h, _ => by simp at h; subst h; rfl
  | a :: acs, ks, h, hok => by
    simp only [List.map_cons, List.mapM_cons, id, Option.bind_eq_bind, Option.pure_def] at h
    obtain ⟨k, hk, h⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨ks', hks, h⟩ := Option.bind_eq_some_iff.mp h
    cases h
    simp only [okVs, Bool.and_eq_true, decide_eq_true_eq] at hok
    obtain ⟨⟨hv, hl⟩, hrest⟩ := hok
    obtain ⟨hw, -⟩ := okV_reg hsig hst hv
    simp only [List.map_cons, checkVs, Bool.and_eq_true]
    refine ⟨⟨hv, ?_⟩, globalBot_checkVs hsig hst acs ks' hks hrest⟩
    have hs := capOf_sound _ hk
    cases k with
    | none => exact wideV_of hs hl (List.suffix_refl _) .bot_v
    | some c => exact wideV_of hs hl (List.suffix_refl _) (.cap (hl.subset (capOf_wf _ hk hw)))

theorem CWFs.of_forall : ∀ {rs : List CTy}, (∀ r ∈ rs, CWF m B r) → CWFs m B rs
  | [], _ => .nil
  | _ :: _, h => .cons (h _ List.mem_cons_self) (CWFs.of_forall fun r hr => h r (.tail _ hr))

theorem CWFs.suffix' (hm : m <:+ m') : ∀ {rs : List CTy}, CWFs m B rs → CWFs m' B rs
  | [], _ => .nil
  | _ :: _, .cons h hs => .cons (CWF.suffix hm h) (CWFs.suffix' hm hs)

theorem VWFs.suffix' (hm : m <:+ m') : ∀ {ts : List VTy}, VWFs m B ts → VWFs m' B ts
  | [], _ => .nil
  | _ :: _, .cons h hs => .cons (VWF.suffix hm h) (VWFs.suffix' hm hs)

theorem CTy.effects_of_sub (h : SubC q r) (hq : q.hasEffects = false) : r.effects = [] := by
  have hsh := subC_shape h
  cases q <;> simp [CTy.hasEffects] at hq
  · obtain ⟨_, rfl, _⟩ := hsh; rfl
  · obtain ⟨_, rfl, _⟩ := hsh; rfl
  · obtain ⟨_, rfl, _⟩ := hsh; rfl

theorem memb_bot_of : ∀ {ks : List (Option CapRef)}, ks.all Option.isSome = false → memb VTy.bot_v (ks.map VTy.ofCap) = true
  | [], h => by simp at h
  | k :: ks, h => by
    cases k with
    | none => simp [memb_iff, VTy.ofCap]
    | some c =>
      simp only [List.all_cons, Option.isSome_some, Bool.true_and] at h
      have := memb_bot_of h
      rw [memb_iff] at this ⊢
      exact .tail _ this

theorem all_botOrCap (ks : List (Option CapRef)) : (ks.map VTy.ofCap).all VTy.botOrCap = true := by
  simp only [List.all_map, List.all_eq_true]
  intro k _; cases k <;> rfl

section
variable {sig : Signature} (hsig : sig.WellFormed) (hst : SigFormed sig)
include hsig hst

theorem okVs_wf : ∀ {as : List AVal}, okVs sig s A Γ Δ m as = true → m <:+ s → VWFs m [] (as.map AVal.ty)
  | [], _, _ => .nil
  | a :: as, h, hm => by
    simp only [okVs, Bool.and_eq_true, decide_eq_true_eq] at h
    exact .cons (VWF.suffix h.1.2 (okV_reg hsig hst h.1.1).1) (okVs_wf h.2 hm)

end

theorem ValsTy.nil_loc (h : ValsTy sig s A Γ Δ [] ts m) : m = [] := by cases h; rfl

theorem FieldsTy.nil_loc (h : FieldsTy sig s A Γ Δ es [] ts m) : m = [] := by cases h; rfl

theorem CasesTy.nil_loc (h : CasesTy sig s A Γ Δ es t mv [] r m) : m = [] := by cases h; rfl

theorem atEffects_of_not {t : CTy} (h : t.hasEffects = false) (E : EffectSet) : t.atEffects E = t ∧ t.effects = [] := by
  cases t <;> simp [CTy.hasEffects] at h <;> exact ⟨rfl, rfl⟩

theorem atEffects_effects {t : CTy} (h : t.hasEffects = true) (E : EffectSet) : (t.atEffects E).effects = E := by
  cases t <;> simp [CTy.hasEffects] at h <;> rfl

theorem atEffects_sub_wf {t : CTy} (hw : CWF ma [] t) (hm : ma <:+ s) :
    SubC t (t.atEffects (Scope.capabilities s)) ∧ CWF s [] (t.atEffects (Scope.capabilities s)) := by
  cases t with
  | fn fs vs cs r =>
    cases hw with
    | fn he hv hc hr =>
      exact ⟨.fn (fun c hc => capabilities_of_mem (hm.subset (he c hc))) (SubVs.refl' _) (SubCs.refl' _) .refl,
        .fn (fun c hc => mem_capabilities hc) (VWFs.suffix' hm hv) (CWFs.suffix' hm hc) (CWF.suffix hm hr)⟩
  | bot_c => exact ⟨.bot_c, .fn (fun c hc => mem_capabilities hc) .nil .nil .bot_c⟩
  | ret _ | bundle _ | handler _ _ => exact ⟨.refl, CWF.suffix hm hw⟩

theorem Widen.fn_res (h : Widen s (.fn fs' ts' rs' r') mq (.fn fs ts rs r) m) : Widen s r' mq r m := by
  rcases h with ⟨he, rfl | ⟨hq, _⟩⟩ | ⟨hs, hw, hr, hm⟩
  · cases he; exact .inl ⟨rfl, .inl rfl⟩
  · simp [CTy.global] at hq
  · obtain ⟨_, _, _, _, he, _, _, _, hr'⟩ := subC_shape hs
    cases he
    cases hw with
    | fn _ _ _ hwr => exact .inr ⟨hr', hwr, .inl (hr.resolve_right (by simp [CTy.global])), hm⟩

set_option hygiene false in
macro "sublab" : term => `(fun x hx => hl x (by simp [Comp.labels, Val.labels, Vals.labels, Comps.labels,
  Fields.labels, Cases.labels, Clauses.labels, Bindings.labels, hx]))

/-! Completeness, by recursion on the unannotated term. Inference runs on `c`, which may hold
unlabelled aborts; the derivation types `c` with them renamed to the clause boundary `ab`. -/

section
variable {sig : Signature} (hsig : sig.WellFormed) (hst : SigFormed sig)
include hsig hst

mutual
theorem inferV_complete : ∀ {L ab s A Γ Δ T M} (v : Val), ValTy sig s A Γ Δ (Val.labelOpt ab v) T M →
    v.FrameFree → Covers L s A Γ Δ → (∀ x ∈ v.labels, x ∈ L) → (∀ l, ab = some l → l ∈ L) →
    ∃ a, inferV sig L ab s A Γ Δ v = some a ∧ okV sig s A Γ Δ a = true ∧ SubV a.ty T ∧ a.loc <:+ M
  | L, ab, s, A, Γ, Δ, T, M, .var i, h, _, _, _, _ => by
    simp only [Val.labelOpt_var] at h
    obtain ⟨t, m, hh, hs, hm⟩ := vexpose h
    simp only [ValHead] at hh
    rcases hh with ⟨hi, hms, hw⟩ | ⟨rfl, hi, hp, hw⟩
    · refine ⟨.var i t (if t.plain then [] else m), by simp [inferV, hi], ?_, hs, ?_⟩
      · by_cases hp : t.plain = true
        · simp [okV, hi, hp, vwf_iff, VWF.plain hw hp]
        · simp [okV, hi, hp, hms, vwf_iff, hw]
      · split
        · exact List.nil_suffix
        · exact hm
    · obtain ⟨⟨t', k⟩, hik, he⟩ := Option.map_eq_some_iff.mp hi
      simp only at he; subst he
      refine ⟨.var i t' [], by simp [inferV, hik, hp], by simp [okV, hik, hp, vwf_iff, hw], hs, List.nil_suffix⟩
  | _, _, _, _, _, _, T, M, .tag n, h, _, _, _, _ => by
    simp only [Val.labelOpt_tag] at h
    obtain ⟨t, m, ⟨rfl, rfl⟩, hs, hm⟩ := vexpose h
    exact ⟨.tag n, rfl, rfl, hs, hm⟩
  | L, ab, s, A, Γ, Δ, T, M, .tuple vs, h, ff, hC, hl, hAb => by
    simp only [Val.labelOpt_tuple] at h
    obtain ⟨t, m, ⟨ts, rfl, hvs⟩, hs, hm⟩ := vexpose h
    obtain ⟨as, has, hss, hok⟩ := inferVs_complete vs hvs ff hC sublab hAb
    have hms := hvs.locality
    simp only [inferV, has, Option.bind_some]
    refine exists_pick hms ?_ fun m1 h1 _ hok1 => ⟨hok1, .trans (.tuple hss) hs, h1.trans hm⟩
    have hn : nilOr as m = m := nilOr_of fun he => by
      subst he
      have := inferVs_erase vs has
      simp only [AVals.erase] at this
      rw [← this] at hvs; exact ValsTy.nil_loc hvs
    simp only [okV, Bool.and_eq_true, decide_eq_true_eq]
    exact ⟨⟨hn, hms⟩, hok m (List.suffix_refl _)⟩
  | L, ab, s, A, Γ, Δ, T, M, .thunk b, h, ff, hC, hl, hAb => by
    simp only [Val.labelOpt_thunk] at h
    obtain ⟨t, m, ⟨r, m', rfl, hms, hw, hb⟩, hs, hm⟩ := vexpose h
    rw [restrict_eq] at hb
    obtain ⟨a, ha, hok, hwa⟩ := inferC_complete b hb ff (hC.restrict hms) (EffCovers.capabilities (hC.restrict hms))
      sublab hAb
    have hreg := okC_reg hsig hst hok
    have hcand : okV sig s A Γ Δ (.thunk m a.ty a) = true := by
      simp only [okV, Bool.and_eq_true, decide_eq_true_eq, cwf_iff, wideC_iff]
      exact ⟨⟨⟨hms, CWF.suffix hreg.2 hreg.1⟩, hok⟩,
        .inr ⟨.refl, CWF.suffix hreg.2 hreg.1, .inl hreg.2, List.suffix_refl _⟩⟩
    simp only [inferV]
    refine exists_findSome hms (by simp [ha, hcand]) ?_
    intro m1 h1 _ x hx
    obtain ⟨a1, e1, hx⟩ := Option.bind_eq_some_iff.mp hx
    split at hx
    · cases hx
      refine ⟨‹_›, ?_, h1.trans hm⟩
      have := inferC_ty b rfl rfl e1 ha
      simp only [AVal.ty, this]
      exact .trans (.thunk hwa.sub) hs
    · cases hx
  | L, ab, s, A, Γ, Δ, T, M, .roll x u w, h, ff, hC, hl, hAb => by
    simp only [Val.labelOpt_roll] at h
    obtain ⟨t, m, ⟨rfl, hwm, hv⟩, hs, hm⟩ := vexpose h
    obtain ⟨aw, haw, hok, hsw, hlw⟩ := inferV_complete w hv ff hC sublab hAb
    have hms := hv.locality
    simp only [inferV, haw, Option.bind_some]
    refine exists_pick hms ?_ fun m1 h1 _ hok1 => ⟨hok1, hs, h1.trans hm⟩
    simp only [okV, Bool.and_eq_true, vwf_iff]
    exact ⟨⟨hwm, hok⟩, wideV_of hsw hlw hms hv.regular⟩
  | L, ab, s, A, Γ, Δ, T, M, .unroll w, h, ff, hC, hl, hAb => by
    simp only [Val.labelOpt_unroll] at h
    obtain ⟨t, m, ⟨x, u, rfl, hv, hwm, hwt⟩, hs, hm⟩ := vexpose h
    obtain ⟨aw, haw, hok, hsw, hlw⟩ := inferV_complete w hv ff hC sublab hAb
    have hms := hv.locality
    rcases muOf_sub _ (subV_complete hsw) with hmu | ⟨hmu, hbot⟩
    · simp only [inferV, haw, hmu, Option.bind_some]
      refine exists_pick hms ?_ fun m1 h1 _ hok1 => ⟨hok1, hs, h1.trans hm⟩
      simp only [okV, Bool.and_eq_true, vwf_iff]
      exact ⟨⟨hok, wideV_of hsw hlw hms hwm⟩, hwt⟩
    · simp only [inferV, haw, hmu, Option.bind_some]
      refine exists_pick hms ?_ fun m1 h1 _ hok1 => ⟨hok1, by simp [AVal.ty, VTy.subst_bot_v]; exact .bot_v,
        h1.trans hm⟩
      simp only [okV, Bool.and_eq_true, vwf_iff, VTy.subst_bot_v]
      exact ⟨⟨hok, wideV_of hbot hlw hms (.mu .bot_v)⟩, .bot_v⟩
  | L, ab, s, A, Γ, Δ, T, M, .cap k n c, h, _, _, _, _ => by
    simp only [Val.labelOpt_cap] at h
    obtain ⟨t, m, ⟨rfl, hc, hms⟩, hs, hm⟩ := vexpose h
    simp only [inferV]
    refine exists_pick hms ?_ fun m1 h1 _ hok1 => ⟨hok1, hs, h1.trans hm⟩
    simp [okV, memb_iff, hc, hms]
theorem inferVs_complete : ∀ {L ab s A Γ Δ ts m} (vs : List Val), ValsTy sig s A Γ Δ (Vals.labelOpt ab vs) ts m →
    Vals.FrameFree vs → Covers L s A Γ Δ → (∀ x ∈ Vals.labels vs, x ∈ L) → (∀ l, ab = some l → l ∈ L) →
    ∃ as, inferVs sig L ab s A Γ Δ vs = some as ∧ SubVs (AVals.ty as) ts ∧
      ∀ m', m <:+ m' → okVs sig s A Γ Δ m' as = true
  | _, _, _, _, _, _, _, _, [], h, _, _, _, _ => by
    simp only [Vals.labelOpt_nil] at h
    cases h
    exact ⟨[], rfl, .nil, fun _ _ => rfl⟩
  | L, ab, s, A, Γ, Δ, _, _, v :: vs, h, ff, hC, hl, hAb => by
    simp only [Vals.labelOpt_cons] at h
    cases h with
    | cons hv hvs hm =>
      obtain ⟨a, ha, hok, hs, hla⟩ := inferV_complete v hv ff.1 hC sublab hAb
      obtain ⟨as, has, hss, hoks⟩ := inferVs_complete vs hvs ff.2 hC sublab hAb
      refine ⟨a :: as, by simp [inferVs, ha, has], by simp only [AVals.ty]; exact .cons hs hss, fun m' hm' => ?_⟩
      simp only [okVs, Bool.and_eq_true, decide_eq_true_eq]
      exact ⟨⟨hok, hla.trans hm'⟩, hoks m' (hm.trans hm')⟩
theorem inferC_complete : ∀ {L ab s A Γ Δ es R M} (c : Comp), CompTy sig s A Γ Δ es (Comp.labelOpt ab c) R M →
    FrameFree c → Covers L s A Γ Δ → EffCovers L es → (∀ x ∈ c.labels, x ∈ L) → (∀ l, ab = some l → l ∈ L) →
    ∃ a, inferC sig L ab s A Γ Δ es c = some a ∧ okC sig s A Γ Δ es a = true ∧ Widen s a.ty a.loc R M
  | _, _, _, _, _, _, _, _, _, .var i, h, _, _, _, _, _ => by
    simp only [Comp.labelOpt_var] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨hi, hms, he, hw⟩ := hh
    refine ⟨.var i q mq, by simp [inferC, hi], ?_, hW⟩
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, effInclb_iff, cwf_iff]
    exact ⟨⟨⟨hi, hms⟩, he⟩, hw⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .ret v, h, ff, hC, _, hl, hAb => by
    simp only [Comp.labelOpt_ret] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨t, rfl, hv⟩ := hh
    obtain ⟨a, ha, hok, hs, hla⟩ := inferV_complete v hv ff hC sublab hAb
    refine ⟨.ret a, by simp [inferC, ha], by simpa [okC] using hok, Widen.trans ?_ hW⟩
    exact .inr ⟨.ret hs, .ret hv.regular, .inl hla, hv.locality⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .letE c b, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_letE] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨t, m₁, hc, hb⟩ := hh
    obtain ⟨ac, hac, hokc, hwc⟩ := inferC_complete c hc ff.1 hC hE sublab hAb
    have hreg := okC_reg hsig hst hokc
    obtain ⟨t', hret, hsv, hwt, hwc', hm1, hml⟩ := retOf_widen hwc hreg.1
    have hes : ac.effLoc <:+ s := hml.trans hreg.2
    obtain ⟨ab', hab, hokb, hwb⟩ := inferC_complete b (CompTy.narrow hb (Narrow.head hsv hm1 hwt Γ)) ff.2
      (hC.cons hes t') hE sublab hAb
    refine ⟨.letE t' ac.effLoc ac ab', by simp [inferC, hac, hret, hab], ?_, Widen.trans hwb hW⟩
    simp only [okC, Bool.and_eq_true, wideC_iff]
    exact ⟨⟨hokc, hwc'⟩, hokb⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .force v, h, ff, hC, _, hl, hAb => by
    simp only [Comp.labelOpt_force] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨av, hav, hokv, hs, hla⟩ := inferV_complete v hh ff hC sublab hAb
    obtain ⟨q', hq', hsq⟩ := thunkOf_sub _ (subV_complete hs)
    have hreg := okV_reg hsig hst hokv
    have hms := hh.locality
    have hwq : CWF mq [] q := by have := hh.regular; cases this; assumption
    simp only [inferC, hav, hq', Option.bind_some]
    refine exists_pick hms ?_ fun m1 h1 _ hok1 => ⟨hok1, Widen.trans (.inr ⟨hsq, hwq, .inl h1, hms⟩) hW⟩
    simp only [okC, Bool.and_eq_true]
    exact ⟨hokv, wideV_of (thunkOf_sound _ hq') hla hms (.thunk (CWF.suffix hla (thunkOf_wf _ hq' hreg.1)))⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .fn fs vs cs b, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_fn] at h
    obtain ⟨q0, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨q, m', rfl, hm, hwf, hb, hm'⟩ := hh
    rw [restrict_eq] at hb
    have hfe : EffCovers L fs := CWF.effCovers hC (CWF.suffix hm hwf)
    obtain ⟨a, ha, hok, hwa⟩ := inferC_complete b hb ff (hC.enter hm vs cs) hfe sublab hAb
    have hreg := okC_reg hsig hst hok
    have hrch : a.loc <:+ Scope.shift mq ∨ a.ty.global = true := hwa.reach.imp (·.trans hm') id
    have hwsh : CWF (Scope.shift mq) [] a.ty := CWF.widen hreg.1 hrch
    have hwfa : CWF mq [] (.fn fs vs cs a.ty) := by
      cases hwf with | fn he hv hc _ => exact .fn he hv hc hwsh.unshift
    have hcand : okC sig s A Γ Δ es (.fn mq fs vs cs a.ty a) = true := by
      simp only [okC, Bool.and_eq_true, decide_eq_true_eq, cwf_iff, wideC_iff]
      exact ⟨⟨⟨hm, hwfa⟩, hok⟩, .inr ⟨.refl, hwsh, hrch, List.suffix_cons _ _⟩⟩
    simp only [inferC]
    refine exists_findSome hm (by simp [ha, hcand]) ?_
    intro m1 h1 _ x hx
    obtain ⟨a1, e1, hx⟩ := Option.bind_eq_some_iff.mp hx
    split at hx
    · cases hx
      have hty := inferC_ty b (by simp only [enterValues_fst]) (by simp only [enterContext_snd]) e1 ha
      refine ⟨‹_›, Widen.trans ?_ hW⟩
      simp only [AComp.ty, AComp.loc, hty]
      exact .inr ⟨.fn (fun _ h => h) (SubVs.refl' _) (SubCs.refl' _) hwa.sub, hwf, .inl h1, hm⟩
    · cases hx
  | L, ab, s, A, Γ, Δ, es, R, M, .app f vs cs, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_app] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨fs, ts, rs, mv, mc, hf, hfs, hvs, hcs⟩ := hh
    obtain ⟨af, haf, hokf, hwf⟩ := inferC_complete f hf ff.1 hC hE sublab hAb
    obtain ⟨avs, havs, hsvs, hokvs⟩ := inferVs_complete vs hvs ff.2.1 hC sublab hAb
    have hregf := okC_reg hsig hst hokf
    have hmv := hvs.locality
    have hms := hf.locality
    have hsh := subC_shape hwf.sub
    cases hT : af.ty with
    | fn fs' ts' rs' r' =>
      rw [hT] at hsh hwf hregf
      obtain ⟨_, _, _, _, he, hinc, hts, hrs, hr⟩ := hsh
      cases he
      have hcw : CWF s [] (.fn fs' ts' rs' r') := CWF.suffix hregf.2 hregf.1
      cases hcw with
      | fn hwe hwts hwrs hwr =>
        obtain ⟨acs, hacs, hchk⟩ := inferArgsAt_complete cs rs' hcs hrs hwrs ff.2.2 hC sublab hAb
        refine ⟨.app fs' ts' rs' r' af.loc af avs acs, by simp [inferC, haf, havs, hT, hacs], ?_,
          Widen.trans (Widen.fn_res hwf) hW⟩
        simp only [okC, Bool.and_eq_true, wideC_iff, effInclb_iff, hT]
        exact ⟨⟨⟨⟨hokf, .inl ⟨rfl, .inl rfl⟩⟩, fun x hx => hfs x (hinc x hx)⟩,
          checkVs_of avs ts' (hokvs s hmv) (SubVs.trans' hsvs hts) hwts (List.suffix_refl _) (List.suffix_refl _)⟩, hchk⟩
    | bot_c =>
      rw [hT] at hwf
      obtain ⟨acs, hacs, hchk, hwfs⟩ := inferArgs_complete cs hcs ff.2.2 hC sublab hAb
      have hwq : CWF mq [] q := by
        rcases hwf with ⟨he, -⟩ | ⟨-, hw, -, -⟩
        · cases he
        · cases hw with | fn _ _ _ hr => exact hr
      have hvw := okVs_wf hsig hst (hokvs s hmv) (List.suffix_refl _)
      refine ⟨.app [] (avs.map AVal.ty) (acs.map fun a => a.ty.atEffects (Scope.capabilities s)) .bot_c s af avs acs,
        by simp [inferC, haf, havs, hT, hacs], ?_, Widen.trans (.inr ⟨.bot_c, hwq, .inr rfl, hms⟩) hW⟩
      have hcws : CWFs s [] (acs.map fun a => a.ty.atEffects (Scope.capabilities s)) :=
        CWFs.of_forall fun r hr => by obtain ⟨a, ha, rfl⟩ := List.mem_map.mp hr; exact hwfs a ha
      simp only [okC, Bool.and_eq_true, wideC_iff, effInclb_iff, hT]
      refine ⟨⟨⟨⟨hokf, .inr ⟨.bot_c, .fn (fun _ h => by cases h) hvw hcws .bot_c, .inr rfl, List.suffix_refl _⟩⟩,
        fun _ h => by cases h⟩, ?_⟩, hchk⟩
      exact checkVs_of avs _ (hokvs s hmv) (by rw [AVals.ty_eq_map]; exact SubVs.refl' _) hvw
        (List.suffix_refl _) (List.suffix_refl _)
    | ret _ => rw [hT] at hsh; obtain ⟨_, he, _⟩ := hsh; cases he
    | bundle _ => rw [hT] at hsh; obtain ⟨_, he, _⟩ := hsh; cases he
    | handler _ _ => rw [hT] at hsh; obtain ⟨_, he, _⟩ := hsh; cases he
  | L, ab, s, A, Γ, Δ, es, R, M, .global n caps, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_global] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    have gb : ∀ f acs ks, f ∈ sig.functions → okVs sig s A Γ Δ s acs = true →
        (acs.map fun a : AVal => a.ty.capOf).mapM id = some ks → ks.length = f.capabilities.length →
        ks.all Option.isSome = false → okC sig s A Γ Δ es (.globalBot f (ks.map VTy.ofCap) acs) = true := by
      intro f acs ks hf hok hks hlen hall
      simp only [okC, Bool.and_eq_true, decide_eq_true_eq, List.length_map]
      exact ⟨⟨⟨⟨memb_iff.mpr hf, hlen⟩, all_botOrCap ks⟩, memb_bot_of hall⟩, globalBot_checkVs hsig hst acs ks hks hok⟩
    rcases hh with ⟨f, refs, rfl, rfl, hf, href, hvs, hinc, hwr⟩ |
      ⟨rfl, rfl, f, ts, mc, rfl, hf, hvs, hlen, hall, hbot⟩
    · have hfind := find?_key (key := FunctionSig.name) hsig.2.1 hf
      obtain ⟨acs, hacs, hsvs, hokvs⟩ := inferVs_complete caps hvs ff hC sublab hAb
      obtain ⟨ks, hks, hlen, -, hrefs⟩ := capsOf_complete acs _ hsvs
        (fun t ht => by obtain ⟨c, -, rfl⟩ := List.mem_map.mp ht; exact .inr ⟨c, rfl⟩)
      have hmq := hvs.locality
      have hlen' : ks.length = f.capabilities.length := by
        rw [hlen, List.length_map, ← href, List.length_map]
      simp only [inferC, hfind, hacs, hks, Option.bind_some]
      split
      · rename_i hall
        rw [hrefs refs rfl hall]
        refine exists_pick hmq ?_ fun m1 h1 _ hok1 => ⟨hok1, Widen.trans (.inr ⟨.refl, hwr, .inl h1, hmq⟩) hW⟩
        have hn : nilOr acs mq = mq := nilOr_of fun he => by
          subst he
          have := inferVs_erase caps hacs
          simp only [AVals.erase] at this
          rw [← this] at hvs; exact ValsTy.nil_loc hvs
        simp only [okC, Bool.and_eq_true, decide_eq_true_eq, inclb_iff, cwf_iff]
        exact ⟨⟨⟨⟨⟨memb_iff.mpr hf, href⟩, hn⟩, checkVs_of acs _ (hokvs mq (List.suffix_refl _)) hsvs
          (ValsTy.regular' hvs) (List.suffix_refl _) hmq⟩, hinc⟩, hwr⟩
      · rename_i hall
        exact ⟨_, rfl, gb f acs ks hf (hokvs s hmq) hks hlen' (by simpa using hall),
          Widen.trans (.inr ⟨.bot_c, hwr, .inr rfl, hmq⟩) hW⟩
    · have hfind := find?_key (key := FunctionSig.name) hsig.2.1 hf
      obtain ⟨acs, hacs, hsvs, hokvs⟩ := inferVs_complete caps hvs ff hC sublab hAb
      obtain ⟨ks, hks, hlen0, hb, -⟩ := capsOf_complete acs ts hsvs hall
      have hall' := hb hbot
      simp only [inferC, hfind, hacs, hks, Option.bind_some, hall', Bool.false_eq_true, ↓reduceIte]
      exact ⟨_, rfl, gb f acs ks hf (hokvs s hvs.locality) hks (hlen0.trans hlen) hall', hW⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .bundle fs, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_bundle] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨ts, rfl, hfs, hn⟩ := hh
    obtain ⟨afs, hafs, hsf, hokf⟩ := inferFields_complete fs hfs ff hC hE sublab hAb
    have hb := CompTy.bundle (es := es) hfs hn
    have hms := hb.locality
    have hwb := CompTy.regular hsig hb
    simp only [inferC, hafs, Option.bind_some]
    refine exists_pick hms ?_ fun m1 h1 _ hok1 => ⟨hok1, Widen.trans (.inr ⟨.bundle hsf, hwb, .inl h1, hms⟩) hW⟩
    have he := inferFields_erase fs hafs
    have hnl : nilOr afs mq = mq := nilOr_of fun h0 => by
      subst h0; simp only [AFields.erase] at he; rw [← he] at hfs; exact FieldsTy.nil_loc hfs
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, he]
    exact ⟨⟨hnl, hokf mq (List.suffix_refl _) hms⟩, hn⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .bundleApp c tag, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_bundleApp] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨ts, hc, hmem⟩ := hh
    obtain ⟨ac, hac, hokc, hwc⟩ := inferC_complete c hc ff hC hE sublab hAb
    have hregc := okC_reg hsig hst hokc
    have hms := hc.locality
    have hwts := CompTy.regular hsig hc
    have hwq : CWF mq [] q := by cases hwts with | bundle hf _ => exact TypeFieldsWF.mem hf hmem
    have hsh := subC_shape hwc.sub
    cases hT : ac.ty with
    | bundle ts' =>
      rw [hT] at hsh hwc
      obtain ⟨_, he, hsf⟩ := hsh
      cases he
      have hnd : (ts.map Prod.fst).Nodup := by cases hwts with | bundle _ h => exact h
      obtain ⟨r', hlk, hsr⟩ := SubFields.lookup hsf hnd hmem
      refine ⟨.bundleApp ts' r' ac.loc ac tag, by simp [inferC, hac, hT, hlk], ?_, Widen.trans ?_ hW⟩
      · simp only [okC, Bool.and_eq_true, wideC_iff, memb_iff, hT]
        exact ⟨⟨hokc, .inl ⟨rfl, .inl rfl⟩⟩, List.mem_of_lookup hlk⟩
      · exact .inr ⟨hsr, hwq, .inl (hwc.loc rfl), hms⟩
    | bot_c =>
      refine ⟨.bundleApp [(tag, .bot_c)] .bot_c ac.loc ac tag, by simp [inferC, hac, hT], ?_,
        Widen.trans (.inr ⟨.bot_c, hwq, .inr rfl, hms⟩) hW⟩
      simp only [okC, Bool.and_eq_true, wideC_iff, memb_iff, hT]
      exact ⟨⟨hokc, .inr ⟨.bot_c, .bundle (.cons .bot_c .nil) (by simp), .inl (List.suffix_refl _), hregc.2⟩⟩,
        by simp⟩
    | ret _ => rw [hT] at hsh; obtain ⟨_, he, _⟩ := hsh; cases he
    | fn _ _ _ _ => rw [hT] at hsh; obtain ⟨_, _, _, _, he, _⟩ := hsh; cases he
    | handler _ _ => rw [hT] at hsh; obtain ⟨_, he, _⟩ := hsh; cases he
  | L, ab, s, A, Γ, Δ, es, R, M, .matchE v bs, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_matchE] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨t, mv, hv, hex, hcs, hwq⟩ := hh
    obtain ⟨av, hav, hokv, hs, hla⟩ := inferV_complete v hv ff.1 hC sublab hAb
    have hregv := okV_reg hsig hst hokv
    have hcs' := CasesTy.narrowScrutinee hcs hs hla hregv.1
    obtain ⟨acs, hacs, hall, hokc⟩ := inferCases_complete bs hcs' hregv.2 ff.2 hC hE sublab hAb
    obtain ⟨j, hj, hjs⟩ := joinAll_lub (rs := (ACases.comps acs).map AComp.ty) (u := q) (fun x hx => by
      obtain ⟨a, ha, rfl⟩ := List.mem_map.mp hx; exact (hall a ha).1)
    have hms := (CompTy.matchE (es := es) hv hex hcs hwq).locality
    have hjw : CWF mq [] j := joinAll_wf hj fun x hx => by
      obtain ⟨a, ha, rfl⟩ := List.mem_map.mp hx; exact (hall a ha).2
    simp only [inferC, hav, hacs, hj, Option.bind_some]
    refine exists_pick hms ?_ fun m1 h1 _ hok1 => ⟨hok1, Widen.trans (.inr ⟨hjs, hwq, .inl h1, hms⟩) hW⟩
    have he := inferCases_erase bs hacs
    have hnl : nilOr acs mq = mq := nilOr_of fun h0 => by
      subst h0; simp only [ACases.erase] at he; rw [← he] at hcs; exact CasesTy.nil_loc hcs
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, cwf_iff, he]
    exact ⟨⟨⟨⟨⟨hokv, wideV_of .refl (List.suffix_refl _) hregv.2 hregv.1⟩, (exhaustive_iff _ _).mp (hex.sub hs)⟩,
      hnl⟩, hokc j mq (fun a ha => joinAll_ub hj _ (List.mem_map_of_mem ha)) hjw (List.suffix_refl _) hms⟩, hjw⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .dup v b, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_dup] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨t, mv, hv, hb⟩ := hh
    obtain ⟨av, hav, hokv, hs, hla⟩ := inferV_complete v hv ff.1 hC sublab hAb
    have hregv := okV_reg hsig hst hokv
    obtain ⟨ab', hab, hokb, hwb⟩ := inferC_complete b (CompTy.narrow hb (Narrow.head hs hla hregv.1 Γ)) ff.2
      (hC.cons hregv.2 _) hE sublab hAb
    refine ⟨.dup av.ty av.loc av ab', by simp [inferC, hav, hab], ?_, Widen.trans hwb hW⟩
    simp only [okC, Bool.and_eq_true]
    exact ⟨⟨hokv, wideV_of .refl (List.suffix_refl _) hregv.2 hregv.1⟩, hokb⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .drop v, h, ff, hC, _, hl, hAb => by
    simp only [Comp.labelOpt_drop] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨t, mv, rfl, rfl, hv⟩ := hh
    obtain ⟨av, hav, hokv, -⟩ := inferV_complete v hv ff hC sublab hAb
    exact ⟨.drop av, by simp [inferC, hav], by simpa [okC] using hokv, hW⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .handler t cs, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_handler] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨caps, rfl, hm, hw, hnd, hcl⟩ := hh
    rw [restrict_eq] at hcl
    have hcl0 := hcl
    cases hcl with
    | mk L' loc h1 h2 h3 hloc hbody hkeys =>
    have hperm := handler_caps hsig hnd h1 h2 h3
    obtain ⟨acs, hacs, hokc⟩ := inferClauses_complete (L := L) cs (fun cap op ts b hmem => by
        obtain ⟨hcap, o, ho, rfl⟩ := h2 cap op ts b hmem
        exact ⟨o, ho, rfl, L', loc cap op, hloc cap op, fun l hl1 hl2 => hbody cap op o b hcap ho hmem l hl1 hl2⟩)
      ff (hC.restrict hm) hE (fun x hx => hl x (by simp [Comp.labels, hx]))
      (fun x hx => hl x (by simp [Comp.labels, hx]))
    have he := inferClauses_erase cs hacs
    have hcand : okC sig s A Γ Δ es (.handler t (cs.map Clause.cap).eraseDups mq acs) = true := by
      have hsh := clausesShape_iff.mpr (by
        cases hcl0.perm hperm.symm with | mk _ _ g1 g2 g3 _ _ g5 => exact ⟨⟨g1, g2, g3⟩, g5⟩)
      simp only [okC, Bool.and_eq_true, decide_eq_true_eq, vwf_iff, he]
      exact ⟨⟨⟨⟨hm, hw⟩, List.nodup_eraseDups' _⟩, hsh⟩, hokc⟩
    simp only [inferC]
    refine exists_findSome hm (by simp [hacs, hcand]) ?_
    intro m1 h1' _ x hx
    obtain ⟨a1, e1, hx⟩ := Option.bind_eq_some_iff.mp hx
    split at hx
    · cases hx
      exact ⟨‹_›, Widen.trans (.inr ⟨.handler hperm, .handler hw, .inl h1', hm⟩) hW⟩
    · cases hx
  | L, ab, s, A, Γ, Δ, es, R, M, .withE bs b, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_withE] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy, Bindings.names_labelOpt] at hh
    obtain ⟨t, L', rfl, hwt, hnd, hbi, hms, hbody⟩ := hh
    obtain ⟨abs, habs, hres, hokb⟩ := inferBindings_complete bs hbi hms ff.1 hC hE sublab hAb
    simp only [inferC]
    generalize hgen : freshLabel (L ++ ctxTypeLabels Γ Δ ++ b.labels) = l
    have hlf : l ∉ L ++ ctxTypeLabels Γ Δ ++ b.labels := hgen ▸ freshLabel_not_mem _
    simp only [List.mem_append, not_or] at hlf
    have hlc := hC.fresh hE hlf.1.1 hlf.1.2
    have hlb : l ∉ (Comp.labelOpt ab b).labels := fun hx => by
      rcases Comp.labels_labelOpt hx with ⟨l', rfl, rfl⟩ | hx
      · exact hlf.1.1 (hAb _ rfl)
      · exact hlf.2 hx
    obtain ⟨l0, hl0⟩ := fresh_exists (L' ++ checkLabels s A Γ Δ es ++ (Comp.labelOpt ab b).labels)
    simp only [List.mem_append, not_or] at hl0
    have hl0s : l0 ∉ Scope.labels s := fun hx => hl0.1.2 (by simp [checkLabels, hx])
    have hd := with_transport (l := l) hsig hst hwt hms (hbody l0 hl0.1.1 hl0s) (Comp.frameFree_labelOpt.mpr ff.2)
      (by simp [hl0.1.2, hl0.2]) (by simp [hlc, hlb])
    obtain ⟨a, ha, hoka, hwa⟩ := inferC_complete (L := l :: L) b hd ff.2 (hC.withE l _) (hE.withE l _)
      (fun x hx => .tail _ (hl x (by simp [Comp.labels, hx]))) (fun l' h' => .tail _ (hAb l' h'))
    have hreg := okC_reg hsig hst hoka
    have hms' : mq <:+ capScope l (Bindings.names bs) ++ s := hms.trans (List.suffix_append _ _)
    have key : ∃ r, ((ABindings.handlers abs).findSome? fun h => h.ty.handlerResult?).orElse
          (fun _ => a.ty.retOf) = some r ∧ SubV r t ∧ VWF mq [] r ∧ okBindings sig s A Γ Δ es r mq abs = true ∧
          Widen (capScope l (Bindings.names bs) ++ s) a.ty a.loc (.ret r) mq := by
      rcases hfs : (ABindings.handlers abs).findSome? (fun h => h.ty.handlerResult?) with _ | r0
      · obtain ⟨t', hret, hsv, hwt', hwc', hm1, -⟩ := retOf_widen hwa hreg.1
        have hnone := List.findSome?_eq_none_iff.mp hfs
        exact ⟨t', by simp [hfs, hret], hsv, VWF.suffix hm1 hwt', hokb t' (VWF.suffix hm1 hwt') (.inl hnone),
          hwc'.up hm1 hms' (.ret (VWF.suffix hm1 hwt'))⟩
      · obtain ⟨x, hx, hxr⟩ := List.exists_of_findSome?_eq_some hfs
        have : r0 = t := by
          rcases hres x hx with h0 | h0 <;> rw [h0] at hxr
          · cases hxr
          · cases hxr; rfl
        subst this
        exact ⟨r0, by simp [hfs], .refl, hwt, hokb r0 hwt (.inr rfl), hwa⟩
    obtain ⟨r, hr, hsr, hwr, hokbr, hwar⟩ := key
    simp only [habs, ha, hr, Option.bind_some]
    refine exists_pick hms ?_ fun m1 h1 _ hok1 => ⟨hok1, Widen.trans (.inr ⟨.ret hsr, .ret hwt, .inl h1, hms⟩) hW⟩
    have heb := inferBindings_erase bs habs
    have hea := inferC_erase b ha
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, vwf_iff, Bool.not_eq_true', memb_eq_false, wideC_iff,
      heb, hea, Bindings.names_labelOpt, List.mem_append, not_or]
    exact ⟨⟨⟨⟨⟨⟨hwr, hnd⟩, hokbr⟩, hms⟩, hlc, hlb⟩, hoka⟩, hwar⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .perform v op vs, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_perform] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    have bot : ∀ av avs, inferV sig L ab s A Γ Δ v = some av → inferVs sig L ab s A Γ Δ vs = some avs →
        okV sig s A Γ Δ av = true → SubV av.ty .bot_v → okVs sig s A Γ Δ s avs = true →
        av.ty.capOf = some none → ∃ a, inferC sig L ab s A Γ Δ es (.perform v op vs) = some a ∧
          okC sig s A Γ Δ es a = true ∧ a.ty = .bot_c ∧ a.loc = [] := by
      intro av avs h1 h2 h3 h4 h5 h6
      refine ⟨.performBot av op avs, by simp [inferC, h1, h2, h6], ?_, rfl, rfl⟩
      have hreg := okV_reg hsig hst h3
      simp only [okC, Bool.and_eq_true]
      exact ⟨⟨h3, wideV_of h4 hreg.2 (List.suffix_refl _) .bot_v⟩, h5⟩
    rcases hh with ⟨ref, o, mv, rfl, hv, ho, hvs, hres⟩ | ⟨rfl, rfl, mc, ts, mv, hv, hvs⟩
    · obtain ⟨av, hav, hokv, hs, hla⟩ := inferV_complete v hv ff.1 hC sublab hAb
      obtain ⟨avs, havs, hsvs, hokvs⟩ := inferVs_complete vs hvs ff.2 hC sublab hAb
      have hms := hv.locality
      have hregv := okV_reg hsig hst hokv
      have hwq : CWF mq [] (.ret o.result) := .ret (VWF.suffix List.nil_suffix (op_closed hsig hst ho).2)
      rcases capOf_sub _ (subV_complete hs) with hk | ⟨hk, hb⟩
      · refine ⟨.perform ref o av.loc av op avs, by simp [inferC, hav, havs, hk, findOp_of hsig ho], ?_,
          Widen.trans (.inr ⟨.refl, hwq, .inl hla, hms⟩) hW⟩
        simp only [okC, Bool.and_eq_true, opAt_iff, vwf_iff]
        exact ⟨⟨⟨⟨hokv, wideV_of (capOf_sound _ hk) (List.suffix_refl _) hregv.2 (.cap (capOf_wf _ hk hregv.1))⟩,
          ho⟩, checkVs_of avs _ (hokvs s hvs.locality) hsvs (VWFs.suffix' List.nil_suffix (op_closed hsig hst ho).1)
          (List.suffix_refl _) (List.suffix_refl _)⟩, hres⟩
      · obtain ⟨a, h1, h2, h3, h4⟩ := bot av avs hav havs hokv hb (hokvs s hvs.locality) hk
        exact ⟨a, h1, h2, by rw [h3, h4]; exact Widen.trans (.inr ⟨.bot_c, hwq, .inr rfl, hms⟩) hW⟩
    · obtain ⟨av, hav, hokv, hs, hla⟩ := inferV_complete v hv ff.1 hC sublab hAb
      obtain ⟨avs, havs, hsvs, hokvs⟩ := inferVs_complete vs hvs ff.2 hC sublab hAb
      obtain ⟨a, h1, h2, h3, h4⟩ := bot av avs hav havs hokv hs (hokvs s hvs.locality)
        (capOf_bot _ (subV_complete hs))
      exact ⟨a, h1, h2, by rw [h3, h4]; exact hW⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .abort w, h, ff, hC, hE, hl, hAb => by
    cases ab with
    | none =>
      simp only [Comp.labelOpt_abort_none] at h
      obtain ⟨q, mq, hh, -⟩ := expose h
      simp [HeadTy] at hh
    | some l =>
      simp only [Comp.labelOpt_abort_some] at h
      obtain ⟨q, mq, hh, hW⟩ := expose h
      simp only [HeadTy] at hh
      obtain ⟨r, mb, mv, rfl, rfl, hlk, hls, hv, hmv⟩ := hh
      obtain ⟨aw, haw, hokw, hs, hla⟩ := inferV_complete w hv ff hC sublab hAb
      have hms := hv.locality
      simp only [inferC, Option.bind_some, haw]
      refine exists_pick hms ?_ fun m1 h1 _ hok1 => ⟨hok1, hW⟩
      simp only [okC, hlk, Bool.and_eq_true, memb_iff, decide_eq_true_eq]
      exact ⟨⟨⟨hls, hokw⟩, wideV_of hs hla hms hv.regular⟩, hmv⟩
  | L, ab, s, A, Γ, Δ, es, R, M, .abortAt k w, h, ff, hC, hE, hl, hAb => by
    simp only [Comp.labelOpt_abortAt] at h
    obtain ⟨q, mq, hh, hW⟩ := expose h
    simp only [HeadTy] at hh
    obtain ⟨r, mb, mv, rfl, rfl, hlk, hls, hv, hmv⟩ := hh
    obtain ⟨aw, haw, hokw, hs, hla⟩ := inferV_complete w hv ff hC sublab hAb
    have hms := hv.locality
    simp only [inferC, Option.bind_some, haw]
    refine exists_pick hms ?_ fun m1 h1 _ hok1 => ⟨hok1, hW⟩
    simp only [okC, hlk, Bool.and_eq_true, memb_iff, decide_eq_true_eq]
    exact ⟨⟨⟨hls, hokw⟩, wideV_of hs hla hms hv.regular⟩, hmv⟩
  | _, _, _, _, _, _, _, _, _, .frame _ _ _ _, _, ff, _, _, _, _ => (ff : False).elim
theorem inferArgsAt_complete : ∀ {L ab s A Γ Δ rs0 m} (cs : List Comp) (rs : List CTy),
    CompsTy sig s A Γ Δ (Comps.labelOpt ab cs) rs0 m → SubCs rs0 rs → CWFs s [] rs → Comps.FrameFree cs →
    Covers L s A Γ Δ → (∀ x ∈ Comps.labels cs, x ∈ L) → (∀ l, ab = some l → l ∈ L) →
    ∃ as, inferArgsAt sig L ab s A Γ Δ cs rs = some as ∧ checkCs sig s A Γ Δ as rs s = true
  | _, _, _, _, _, _, _, _, [], rs, h, hs, _, _, _, _, _ => by
    simp only [Comps.labelOpt_nil] at h
    cases h; cases hs; exact ⟨[], rfl, rfl⟩
  | L, ab, s, A, Γ, Δ, _, _, c :: cs, rs, h, hs, hw, ff, hC, hl, hAb => by
    simp only [Comps.labelOpt_cons] at h
    cases h with
    | cons hc hcs hm =>
      cases hs with
      | cons hs1 hs2 =>
        cases hw with
        | cons hw1 hw2 =>
          obtain ⟨a, ha, hok, hwa⟩ := inferC_complete c (.effects hc (subC_effects hs1)) ff.1 hC
            (CWF.effCovers hC hw1) sublab hAb
          obtain ⟨as, has, hchk⟩ := inferArgsAt_complete cs _ hcs hs2 hw2 ff.2 hC sublab hAb
          refine ⟨a :: as, by simp [inferArgsAt, ha, has], ?_⟩
          simp only [checkCs, Bool.and_eq_true, wideC_iff]
          exact ⟨⟨hok, hwa.trans_sub hs1 hw1 hc.locality (List.suffix_refl _)⟩, hchk⟩
theorem inferArgs_complete : ∀ {L ab s A Γ Δ rs m} (cs : List Comp),
    CompsTy sig s A Γ Δ (Comps.labelOpt ab cs) rs m → Comps.FrameFree cs → Covers L s A Γ Δ →
    (∀ x ∈ Comps.labels cs, x ∈ L) → (∀ l, ab = some l → l ∈ L) →
    ∃ as, inferArgs sig L ab s A Γ Δ cs = some as ∧
      checkCs sig s A Γ Δ as (as.map fun a => a.ty.atEffects (Scope.capabilities s)) s = true ∧
      ∀ a ∈ as, CWF s [] (a.ty.atEffects (Scope.capabilities s))
  | _, _, _, _, _, _, _, _, [], h, _, _, _, _ => by
    simp only [Comps.labelOpt_nil] at h
    cases h; exact ⟨[], rfl, rfl, by simp⟩
  | L, ab, s, A, Γ, Δ, _, _, c :: cs, h, ff, hC, hl, hAb => by
    simp only [Comps.labelOpt_cons] at h
    cases h with
    | cons hc hcs hm =>
      have hrw := CompTy.regular hsig hc
      have hinc := CWF.effects_caps (CWF.suffix hc.locality hrw)
      obtain ⟨a, ha, hok, hwa⟩ := inferC_complete c (.effects hc hinc) ff.1 hC (EffCovers.capabilities hC)
        sublab hAb
      obtain ⟨as, has, hchk, hwfs⟩ := inferArgs_complete cs hcs ff.2 hC sublab hAb
      have hreg := okC_reg hsig hst hok
      cases hE : a.ty.hasEffects
      · have he0 := CTy.effects_of_sub hwa.sub hE
        have hc0 := hc
        rw [he0] at hc0
        obtain ⟨a', ha', hok', -⟩ := inferC_complete c hc0 ff.1 hC (fun x hx => by simp at hx) sublab hAb
        have hty := inferC_ty c rfl rfl ha' ha
        have hE' : a'.ty.hasEffects = false := hty ▸ hE
        have hreg' := okC_reg hsig hst hok'
        obtain ⟨hat, hef⟩ := atEffects_of_not hE' (Scope.capabilities s)
        refine ⟨a' :: as, by simp [inferArgs, ha, hE, ha', has], ?_, ?_⟩
        · simp only [List.map_cons, checkCs, Bool.and_eq_true, wideC_iff, hat, hef]
          exact ⟨⟨hok', .inr ⟨.refl, CWF.suffix hreg'.2 hreg'.1, .inl hreg'.2, List.suffix_refl _⟩⟩, hchk⟩
        · intro x hx
          rcases List.mem_cons.mp hx with rfl | hx
          · rw [hat]; exact CWF.suffix hreg'.2 hreg'.1
          · exact hwfs x hx
      · obtain ⟨hsubE, hwE⟩ := atEffects_sub_wf hreg.1 hreg.2
        refine ⟨a :: as, by simp [inferArgs, ha, hE, has], ?_, ?_⟩
        · simp only [List.map_cons, checkCs, Bool.and_eq_true, wideC_iff, atEffects_effects hE]
          exact ⟨⟨hok, .inr ⟨hsubE, hwE, .inl hreg.2, List.suffix_refl _⟩⟩, hchk⟩
        · intro x hx
          rcases List.mem_cons.mp hx with rfl | hx
          · exact hwE
          · exact hwfs x hx
theorem inferFields_complete : ∀ {L ab s A Γ Δ es ts m} (fs : List (String × Comp)),
    FieldsTy sig s A Γ Δ es (Fields.labelOpt ab fs) ts m → Fields.FrameFree fs → Covers L s A Γ Δ →
    EffCovers L es → (∀ x ∈ Fields.labels fs, x ∈ L) → (∀ l, ab = some l → l ∈ L) →
    ∃ as, inferFields sig L ab s A Γ Δ es fs = some as ∧ SubFields (AFields.types as) ts ∧
      ∀ m', m <:+ m' → m' <:+ s → okFields sig s A Γ Δ es m' as = true
  | _, _, _, _, _, _, _, _, _, [], h, _, _, _, _, _ => by
    simp only [Fields.labelOpt_nil] at h
    cases h; exact ⟨[], rfl, .nil, fun _ _ _ => rfl⟩
  | L, ab, s, A, Γ, Δ, es, _, _, (tag, c) :: fs, h, ff, hC, hE, hl, hAb => by
    simp only [Fields.labelOpt_cons] at h
    cases h with
    | cons hc hfs hm =>
      obtain ⟨a, ha, hok, hwa⟩ := inferC_complete c hc ff.1 hC hE sublab hAb
      obtain ⟨as, has, hsf, hokf⟩ := inferFields_complete fs hfs ff.2 hC hE sublab hAb
      have hreg := okC_reg hsig hst hok
      refine ⟨.mk tag a.ty a :: as, by simp [inferFields, ha, has], by simp only [AFields.types]; exact .cons hwa.sub hsf,
        fun m' h1 h2 => ?_⟩
      simp only [okFields, Bool.and_eq_true, wideC_iff]
      have hr : a.loc <:+ m' ∨ a.ty.global = true := hwa.reach.imp (·.trans h1) id
      exact ⟨⟨hok, .inr ⟨.refl, CWF.widen hreg.1 hr, hr, h2⟩⟩, hokf m' (hm.trans h1) h2⟩
theorem inferCases_complete : ∀ {L ab s A Γ Δ es t mv r m} (bs : List (Pat × Comp)),
    CasesTy sig s A Γ Δ es t mv (Cases.labelOpt ab bs) r m → mv <:+ s → Cases.FrameFree bs →
    Covers L s A Γ Δ → EffCovers L es → (∀ x ∈ Cases.labels bs, x ∈ L) → (∀ l, ab = some l → l ∈ L) →
    ∃ as, inferCases sig L ab s A Γ Δ es t mv bs = some as ∧
      (∀ a ∈ ACases.comps as, SubC a.ty r ∧ CWF m [] a.ty) ∧
      ∀ j m', (∀ a ∈ ACases.comps as, SubC a.ty j) → CWF m' [] j → m <:+ m' → m' <:+ s →
        okCases sig s A Γ Δ es t mv j m' as = true
  | _, _, _, _, _, _, _, _, _, _, _, [], h, _, _, _, _, _, _ => by
    simp only [Cases.labelOpt_nil] at h
    cases h; exact ⟨[], rfl, by simp [ACases.comps], fun _ _ _ _ _ _ => rfl⟩
  | L, ab, s, A, Γ, Δ, es, t, mv, r, _, (p, b) :: bs, h, hmv, ff, hC, hE, hl, hAb => by
    simp only [Cases.labelOpt_cons] at h
    cases h with
    | cons hp hb hbs hm =>
      obtain ⟨a, ha, hok, hwa⟩ := inferC_complete b hb ff.1 (hC.bind hmv _) hE sublab hAb
      obtain ⟨as, has, hall, hokc⟩ := inferCases_complete bs hbs hmv ff.2 hC hE sublab hAb
      have hreg := okC_reg hsig hst hok
      refine ⟨.mk p a :: as, by simp [inferCases, ha, has], ?_, ?_⟩
      · intro x hx
        simp only [ACases.comps, List.mem_cons] at hx
        rcases hx with rfl | hx
        · exact ⟨hwa.sub, CWF.widen hreg.1 hwa.reach⟩
        · obtain ⟨h1, h2⟩ := hall x hx; exact ⟨h1, CWF.suffix hm h2⟩
      · intro j m' hj hjw h1 h2
        simp only [okCases, Bool.and_eq_true, wideC_iff, casePattern?_iff]
        have hr : a.loc <:+ m' ∨ a.ty.global = true := hwa.reach.imp (·.trans h1) id
        exact ⟨⟨⟨hp, hok⟩, .inr ⟨hj a (by simp [ACases.comps]), hjw, hr, h2⟩⟩,
          hokc j m' (fun x hx => hj x (by simp [ACases.comps, hx])) hjw (hm.trans h1) h2⟩
theorem inferClauses_complete : ∀ {L s A Γ Δ es r} (cs : List Clause),
    (∀ cap op ts b, Clause.mk cap op ts b ∈ cs → ∃ o, OperationAt sig cap op o ∧ ts = o.params ∧
      ∃ (L' : List Nat) (ml : Scope), ml <:+ s ∧ ∀ l, l ∉ L' → l ∉ Scope.labels s →
        CompTy sig (.abort l :: s) ((l, (r, s)) :: A) (o.params.map (·, .abort l :: s) ++ Γ) Δ es
          (b.labelAbort l) (.ret o.result) ml) →
    Clauses.FrameFree cs → Covers L s A Γ Δ → EffCovers L es → (∀ x ∈ Clauses.labels cs, x ∈ L) →
    (∀ x ∈ r.labels, x ∈ L) →
    ∃ as, inferClauses sig L s A Γ Δ es r cs = some as ∧ okClauses sig s A Γ Δ es r as = true
  | _, _, _, _, _, _, _, [], _, _, _, _, _, _ => ⟨[], rfl, rfl⟩
  | L, s, A, Γ, Δ, es, r, .mk cap op ts b :: cs, hcl, ff, hC, hE, hl, hr => by
    obtain ⟨o, ho, rfl, L', ml, hml, hb⟩ := hcl cap op ts b List.mem_cons_self
    obtain ⟨as, has, hok⟩ := inferClauses_complete cs (fun cap op ts b hm => hcl cap op ts b (.tail _ hm)) ff.2 hC hE
      (fun x hx => hl x (by simp [Clauses.labels, hx])) hr
    have hfo : findClauseOp sig cap op o.params = some o := by simp [findClauseOp, findOp_of hsig ho]
    simp only [inferClauses, hfo, Option.bind_some]
    generalize hgen : freshLabel (L ++ ctxTypeLabels Γ Δ ++ r.labels ++ b.labels) = l
    have hlf : l ∉ L ++ ctxTypeLabels Γ Δ ++ r.labels ++ b.labels := hgen ▸ freshLabel_not_mem _
    simp only [List.mem_append, not_or] at hlf
    have hlc := hC.fresh hE hlf.1.1.1 hlf.1.1.2
    obtain ⟨l0, hl0⟩ := fresh_exists (L' ++ checkLabels s A Γ Δ es ++ r.labels ++ b.labels)
    simp only [List.mem_append, not_or] at hl0
    have hl0s : l0 ∉ Scope.labels s := fun hx => hl0.1.1.2 (by simp [checkLabels, hx])
    have hcls := op_closed hsig hst ho
    have hd0 : CompTy sig (.abort l0 :: s) ((l0, (r, s)) :: A) (o.params.map (·, .abort l0 :: s) ++ Γ) Δ es
        (b.labelAbort l0) (.ret o.result) s :=
      .sub (hb l0 hl0.1.1.1 hl0s) .refl (.ret (VWF.suffix List.nil_suffix hcls.2)) hml (List.suffix_cons _ _)
    have hbff : FrameFree b := ff.1
    have hd := clause_transport (l := l) hsig hst hcls.1 hcls.2 hd0 ((Comp.frameFree_labelAbort b l0).mpr hbff)
      (by simp [hl0.1.1.2, hl0.1.2, hl0.2]) (by simp [hlc, hlf.1.2, hlf.2])
    obtain ⟨a, ha, hoka, hwa⟩ := inferC_complete (L := l :: L) (ab := some l) b hd hbff (hC.clause hr l o.params)
      (hE.mono fun x hx => .tail _ hx) (fun x hx => .tail _ (hl x (by simp [Clauses.labels, hx])))
      (fun l' h' => by cases h'; exact List.mem_cons_self)
    have hun : a.erase.unlabel l = b := by
      rw [inferC_erase b ha]; exact Comp.unlabel_labelAbort b l hlf.2
    have hwa' := hwa.up (List.suffix_refl _) (List.suffix_cons _ _) (.ret (VWF.suffix List.nil_suffix hcls.2))
    refine ⟨.mk cap op o.params l a :: as, by simp [ha, has], ?_⟩
    simp only [okClauses, Bool.and_eq_true, hok, and_true, Bool.not_eq_true', memb_eq_false, hun,
      List.all_eq_true, Bool.or_eq_true, decide_eq_false_iff_not, Bool.and_eq_false_iff,
      List.mem_append, not_or]
    refine ⟨⟨⟨hlc, hlf.1.2⟩, hlf.2⟩, fun d hd => ?_⟩
    by_cases hn : d.name = cap
    · refine .inr fun o' ho' => ?_
      by_cases hm : o'.name = op ∧ o'.params = o.params
      · have := operation_unique hsig ⟨d, hd, hn, ho', hm.1⟩ ho
        subst this
        exact .inr ⟨hoka, wideC_iff.mpr hwa'⟩
      · refine .inl ?_
        by_cases h1 : o'.name = op
        · exact .inr (fun h2 => hm ⟨h1, h2⟩)
        · exact .inl h1
    · exact .inl hn
theorem inferBindings_complete : ∀ {L ab s A Γ Δ es t m} (bs : List Binding),
    BlockHandlersIndependent sig s A Γ Δ es t m (Bindings.labelOpt ab bs) → m <:+ s → Bindings.FrameFree bs →
    Covers L s A Γ Δ → EffCovers L es → (∀ x ∈ Bindings.labels bs, x ∈ L) → (∀ l, ab = some l → l ∈ L) →
    ∃ as, inferBindings sig L ab s A Γ Δ es bs = some as ∧
      (∀ h ∈ ABindings.handlers as, h.ty.handlerResult? = none ∨ h.ty.handlerResult? = some t) ∧
      ∀ r', VWF m [] r' → ((∀ h ∈ ABindings.handlers as, h.ty.handlerResult? = none) ∨ r' = t) →
        okBindings sig s A Γ Δ es r' m as = true
  | _, _, _, _, _, _, _, _, _, [], _, _, _, _, _, _, _ => ⟨[], rfl, by simp [ABindings.handlers], fun _ _ _ => rfl⟩
  | L, ab, s, A, Γ, Δ, es, t, m, .mk ns hd :: bs, h, hms, ff, hC, hE, hl, hAb => by
    simp only [Bindings.labelOpt_cons] at h
    cases h with
    | cons hh hmh hrest =>
      obtain ⟨a, ha, hok, hwa⟩ := inferC_complete hd hh ff.1 hC hE sublab hAb
      obtain ⟨as, has, hres, hokb⟩ := inferBindings_complete bs hrest hms ff.2 hC hE sublab hAb
      have hsh := subC_shape hwa.sub
      have hty : a.ty = .bot_c ∨ ∃ caps, a.ty = .handler t caps := by
        cases hT : a.ty <;> rw [hT] at hsh
        · obtain ⟨_, he, _⟩ := hsh; cases he
        · obtain ⟨_, _, _, _, he, _⟩ := hsh; cases he
        · obtain ⟨_, he, _⟩ := hsh; cases he
        · obtain ⟨_, he, _⟩ := hsh; cases he; exact .inr ⟨_, rfl⟩
        · exact .inl rfl
      refine ⟨.mk ns a :: as, by simp [inferBindings, ha, has], ?_, ?_⟩
      · intro x hx
        simp only [ABindings.handlers, List.mem_cons] at hx
        rcases hx with rfl | hx
        · rcases hty with h | ⟨caps, h⟩ <;> simp [h, CTy.handlerResult?]
        · exact hres x hx
      · intro r' hr' hor
        simp only [okBindings, Bool.and_eq_true, wideC_iff]
        refine ⟨⟨hok, ?_⟩, hokb r' hr' ?_⟩
        · rcases hor with hn | rfl
          · have := hn a (by simp [ABindings.handlers])
            rcases hty with h | ⟨caps, h⟩
            · rw [h]; exact .inr ⟨.bot_c, .handler hr', .inr rfl, hms⟩
            · rw [h] at this; simp [CTy.handlerResult?] at this
          · exact hwa.up hmh hms (.handler hr')
        · rcases hor with hn | rfl
          · exact .inl fun x hx => hn x (by simp [ABindings.handlers, hx])
          · exact .inr rfl
end

end

theorem checkLabels_covers {c : Comp} : Covers (checkLabels s A Γ Δ es ++ c.labels) s A Γ Δ ∧
    EffCovers (checkLabels s A Γ Δ es ++ c.labels) es := by
  refine ⟨⟨fun x hx => ?_, fun x hx => ?_, fun e he x hx => ?_, fun e he x hx => ?_⟩, fun x hx => ?_⟩ <;>
    simp only [checkLabels, List.mem_append]
  · exact .inl (.inl (.inl (.inl (.inl hx))))
  · exact .inl (.inl (.inl (.inl (.inr hx))))
  · exact .inl (.inl (.inl (.inr (List.mem_flatMap.mpr ⟨e, he, List.mem_append_right _ hx⟩))))
  · exact .inl (.inl (.inr (List.mem_flatMap.mpr ⟨e, he, List.mem_append_left _ hx⟩)))
  · exact .inl (.inr hx)

section
variable {sig : Signature} (hsig : sig.WellFormed) (hst : SigFormed sig)
include hsig hst

/-- Inference is complete and principal: a typed frame-free computation is inferred, and every
type and locality it has are reached from the inferred ones by `Widen`. -/
theorem infer_complete (h : CompTy sig s A Γ Δ es c r m) (hff : FrameFree c) :
    ∃ a, infer sig s A Γ Δ es c = some a ∧ Widen s a.ty a.loc r m := by
  obtain ⟨hC, hE⟩ := checkLabels_covers (s := s) (A := A) (Γ := Γ) (Δ := Δ) (es := es) (c := c)
  obtain ⟨a, ha, hok, hw⟩ := inferC_complete hsig hst (ab := none) c h hff hC hE
    (fun x hx => List.mem_append_right _ hx) (fun _ h => by cases h)
  exact ⟨a, by simp [infer, ha, hok], hw⟩

/-- A frame-free computation has type `r` at locality `m` exactly when inference succeeds with
a head type and locality that widen to them. -/
theorem compTy_iff_infer (hff : FrameFree c) :
    CompTy sig s A Γ Δ es c r m ↔ ∃ a, infer sig s A Γ Δ es c = some a ∧ Widen s a.ty a.loc r m := by
  refine ⟨fun h => infer_complete hsig hst h hff, fun ⟨a, ha, hw⟩ => ?_⟩
  exact hw.cast (infer_sound hsig hst ha).2

end

end Lumo.Soundness.Unified
